import { useCallback, useEffect, useRef, useState } from "react";
import type { ExportConfig } from "@plscompare/shared/types";
import { shortenVideoForUpload } from "./shortenVideoForUpload";
import axios, { type AxiosProgressEvent } from "axios";
import posthog from "../../../../posthog";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Which step of an export failed: trimming in the browser, uploading, rendering on the server, or checking its status. */
type ExportStage = "preprocessing" | "upload" | "rendering" | "status_check";

const MAX_LOGGED_STACK_LENGTH = 2000;

// PostHog serializes event properties as JSON, where Error objects (and DOMExceptions) become {}.
// Flatten them into plain values; `reason` is always a string.
function getErrorProperties(error: unknown) {
  if (axios.isAxiosError(error)) {
    const data: unknown = error.response?.data;
    return {
      reason: isRecord(data) && typeof data.error === "string" ? data.error : error.message,
      error_name: error.name,
      error_code: error.code,
      http_status: error.response?.status,
    };
  }
  if (error instanceof Error) {
    return {
      reason: error.message,
      error_name: error.name,
      stack: error.stack?.slice(0, MAX_LOGGED_STACK_LENGTH),
    };
  }
  return { reason: String(error) };
}

function captureExportFailure(stage: ExportStage, error: unknown, properties?: Record<string, unknown>) {
  posthog.capture("export_failed", { stage, ...getErrorProperties(error), ...properties });
}

export function useVideoExport() {
  const [phase, setPhase] = useState<"Uploading" | "Rendering" | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const jobId = useRef<string | null>(null);
  const preprocessingController = useRef<AbortController | null>(null);

  const BACKEND_URL = String(import.meta.env.VITE_BACKEND_URL ?? "");

  const cancelExport = useCallback(() => {
    const currentJobId = jobId.current;
    jobId.current = null;

    if (preprocessingController.current) {
      preprocessingController.current.abort();
      preprocessingController.current = null;
    }

    if (currentJobId) {
      void fetch(`${BACKEND_URL}/exports/${currentJobId}`, { method: "DELETE" }).catch(() => undefined);
    }
  }, [BACKEND_URL]);

  const startExport = async (files: File[], config: ExportConfig) => {
    if (jobId.current || preprocessingController.current) return;

    const controller = new AbortController();
    preprocessingController.current = controller;
    setPhase("Uploading");
    setProgress(0);
    setError(null);
    let stage: ExportStage = "preprocessing";

    try {
      if (files.length !== config.videos.length) {
        throw new Error("The selected files do not match the export configuration.");
      }

      const shortenedFiles: File[] = [];
      const videos: ExportConfig["videos"] = [];

      // Process one file at a time to limit peak browser memory usage.
      for (let index = 0; index < files.length; index++) {
        const video = config.videos[index];
        const shortened = await shortenVideoForUpload(files[index], video.times, controller.signal);
        shortenedFiles.push(shortened.file);
        videos.push({ ...video, sourceTimeOffset: shortened.sourceTimeOffset });
      }

      const body = new FormData();
      body.append("config", JSON.stringify({ ...config, videos }));
      shortenedFiles.forEach((file) => {
        body.append("files", file);
      });

      stage = "upload";
      let response;
      try {
        response = await axios(`${BACKEND_URL}/exports`, {
          method: "POST",
          data: body,
          signal: controller.signal,
          onUploadProgress: (progressEvent: AxiosProgressEvent) => {
            const percentage = Math.round((progressEvent.progress ?? 0) * 100);
            setProgress(percentage);
          },
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        setError("Couldn't upload videos.");
        captureExportFailure("upload", error);
        return;
      }

      const startPayload: unknown = response.data;
      if (!isRecord(startPayload) || typeof startPayload.jobId !== "string") {
        throw new Error("The server returned an invalid response.");
      }
      jobId.current = startPayload.jobId;
      const pollingJobId = startPayload.jobId;
      let failCount = 0;
      let lastHttpStatus: number | undefined;
      await poll();
      async function poll() {
        if (jobId.current !== pollingJobId) return;

        try {
          const currentJobId = jobId.current;
          if (!currentJobId) {
            cancelExport();
            return;
          }

          const statusResponse = await fetch(`${BACKEND_URL}/exports/${currentJobId}`).catch((error: unknown) => {
            failCount++;
            lastHttpStatus = undefined;
            throw new Error(String(error));
          });

          if (jobId.current !== pollingJobId) {
            return;
          }

          if (!statusResponse.ok) {
            failCount++;
            lastHttpStatus = statusResponse.status;
            if (failCount >= 3) {
              // e.g. 404 when the server restarted mid-export and lost the job
              throw new Error(`Export status request returned HTTP ${String(statusResponse.status)}.`);
            }
            return;
          }

          const job: unknown = await statusResponse.json().catch(() => {
            failCount = 3;
            throw new Error("Received malformed JSON from server.");
          });

          if (jobId.current !== pollingJobId) {
            return;
          }

          if (!isRecord(job) || typeof job.status !== "string") {
            failCount = 3;
            throw new Error("Invalid response.");
          }
          if (typeof job.progress === "number") setProgress(job.progress);
          setPhase("Rendering");
          failCount = 0;
          lastHttpStatus = undefined;

          if (job.status === "failed") {
            setError("The export failed.");
            captureExportFailure("rendering", typeof job.error === "string" ? job.error : "Unknown rendering error");
            jobId.current = null;
            cancelExport();
            return;
          }

          if (job.status === "canceled") {
            jobId.current = null;
            cancelExport();
            return;
          }

          if (job.status === "complete" && typeof job.downloadUrl === "string") {
            setProgress(100);
            posthog.capture("export_completed")
            window.location.assign(`${BACKEND_URL}${job.downloadUrl}`);
            jobId.current = null;
          }
        } catch (pollError: unknown) {
          console.error("Failed to check export status:", pollError);
          if (jobId.current !== pollingJobId) return;
          if (failCount >= 3) {
            setError("Export failed.");
            captureExportFailure("status_check", pollError, { http_status: lastHttpStatus });
            cancelExport();
          }
        } finally {
          if (jobId.current === pollingJobId) setTimeout(poll, 1000);
        }
      }
    } catch (exportError: unknown) {
      if (!controller.signal.aborted) {
        setError("Export failed.");
        captureExportFailure(stage, exportError);
        cancelExport();
      }
    } finally {
      if (preprocessingController.current === controller) {
        preprocessingController.current = null;
      }
    }
  };

  useEffect(() => {
    return () => {
      cancelExport();
    };
  }, [cancelExport]);

  return {
    startExport,
    phase,
    progress,
    cancelExport,
    error,
  };
}
