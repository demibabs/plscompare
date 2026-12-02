import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { cn } from "../../utils/cn";
import { clear, get, set, update } from "idb-keyval";
import { useNavigate } from "react-router-dom";
import type { VideoData } from "../compare/sideBySideEditor/SideBySideEditor";
import { getFrameData, type FrameData } from "../../utils/getFrameData";
import posthog from "../../posthog";
import { checkIsSupportedVideo } from "../../utils/checkIsSupportedVideo";
import { getVideoCodec } from "../../utils/getVideoCodec";

/** Step of adding clips that was running when an unexpected error happened, for error reports. */
type UploadStage = "checking" | "reading_saved_files" | "scanning" | "saving";

function megabytes(bytes: number) {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

function fileExtension(name: string) {
  const lastDot = name.lastIndexOf(".");
  return lastDot > 0 ? name.slice(lastDot + 1).toLowerCase() : "";
}

export function FileUploadButton() {
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [userFiles, setUserFiles] = useState<{ file: File; frameData: FrameData }[]>([]);
  const [statusMessage, setStatusMessage] = useState("");
  const [progress, setProgress] = useState(0);
  // What handleFileChange was doing, so unexpected errors can be reported with context.
  const uploadAttempt = useRef<{
    stage: UploadStage;
    files: File[];
    fileIndex: number | null;
    savedFileCount: number | null;
  } | null>(null);

  // Makes sure button is initially synced with files user has submitted
  useEffect(() => {
    async function getUserFiles() {
      await get("user-files").then((uFiles: { file: File; frameData: FrameData }[] | undefined) => {
        if (uFiles) {
          setUserFiles(uFiles);
          if (uFiles.length === 1) {
            setStatusMessage("Submit at least 1 more file to proceed.");
          }
        }
      });
    }
    void getUserFiles();
  }, []);

  async function handleFileChange(event: ChangeEvent<HTMLInputElement, HTMLInputElement>) {
    if (!event.target.files) {
      return;
    }
    const newFiles = Array.from(event.target.files);
    if (newFiles.some((nFile) => nFile.size === 0)) {
      setStatusMessage("All files must be larger than 0 bytes.");
      posthog.capture("file_upload_error", { reason: "zero_byte_file", file_count: newFiles.length });
      return;
    }
    const attempt: { stage: UploadStage; files: File[]; fileIndex: number | null; savedFileCount: number | null } = {
      stage: "checking",
      files: newFiles,
      fileIndex: null,
      savedFileCount: null,
    };
    uploadAttempt.current = attempt;
    for (const [index, file] of newFiles.entries()) {
      attempt.fileIndex = index;
      const isSupported = await checkIsSupportedVideo(file);

      if (!isSupported) {
        setStatusMessage("That file type is not supported.");
        posthog.capture("file_upload_error", { reason: "unsupported_file_type", file_count: newFiles.length });
        return;
      }
    }

    attempt.stage = "reading_saved_files";
    attempt.fileIndex = null;
    const oldFiles: { file: File; frameData: FrameData }[] = (await get("user-files")) ?? [];
    attempt.savedFileCount = oldFiles.length;
    if (oldFiles.length + newFiles.length > 10) {
      setStatusMessage("Max of 10 videos.");
      posthog.capture("file_upload_error", { reason: "files_too_many", file_count: newFiles.length });
      return;
    }
    const oldFileSizes = oldFiles.reduce((acc, oF) => acc + oF.file.size, 0);
    const newFileSizes = newFiles.reduce((acc, nf) => acc + nf.size, 0);
    if (oldFileSizes + newFileSizes > 1024 * 1024 * 500) {
      setStatusMessage("Max total file size is 500mb.");
      posthog.capture("file_upload_error", { reason: "files_too_big", file_count: newFiles.length });
      return;
    }
    setProgress(0.01);

    const framesData: FrameData[] = [];

    attempt.stage = "scanning";
    for (const [index, file] of newFiles.entries()) {
      attempt.fileIndex = index;
      framesData.push(
        await getFrameData(file, (num) => {
          setProgress(Math.max((index + num) / newFiles.length, 0.01));
        }),
      );
    }

    attempt.stage = "saving";
    attempt.fileIndex = null;
    // Put data into { file, frameData } form
    const returnedData = newFiles.map((nF, index) => ({ file: nF, frameData: framesData[index] }));
    await set("user-files", oldFiles.concat(returnedData));
    if (userFiles.length + newFiles.length === 1) setStatusMessage("Submit at least 1 more file to proceed.");
    else setStatusMessage("");
    posthog.capture("files_uploaded", {
      new_file_count: newFiles.length,
      total_file_count: userFiles.length + newFiles.length,
    });
    setUserFiles((uFiles) => uFiles.concat(returnedData));
    const newVideosData: VideoData[] = newFiles.map(() => {
      return {
        label: null,
        times: {
          start: null,
          end: null,
        },
      };
    });
    await update("videos-data", (vsData: VideoData[] | undefined) => {
      if (vsData) return vsData.concat(newVideosData);
      else return newVideosData;
    });
  }

  // Reports an unexpected failure with enough context to diagnose it. `reason` keeps its old format
  // so existing PostHog filters still work.
  async function captureUploadFailure(error: unknown) {
    const attempt = uploadAttempt.current;
    const files = attempt?.files ?? [];
    const failingFile = files.at(attempt?.fileIndex ?? 0);
    posthog.capture("file_upload_error", {
      reason: String(error),
      stage: attempt?.stage ?? "unknown",
      error_name: error instanceof Error ? error.name : error === null ? "null" : typeof error,
      file_count: files.length,
      saved_file_count: attempt?.savedFileCount ?? undefined,
      file_sizes_mb: files.map((file) => megabytes(file.size)),
      file_types: files.map((file) => file.type || "(none)"),
      file_extensions: files.map((file) => fileExtension(file.name)),
      failing_file_index: attempt?.fileIndex ?? undefined,
      failing_file_codec: failingFile ? await getVideoCodec(failingFile) : undefined,
    });
  }

  return (
    // Status message wrapper
    <div
      className={cn("indicator flex justify-center gap-3", {
        "tooltip tooltip-bottom tooltip-open tooltip-neutral before:text-lg": statusMessage,
      })}
      data-tip={statusMessage}
    >
      {userFiles.length > 0 && (
        <>
          {/* X button */}
          <span className="indicator-item tooltip" data-tip={userFiles.map((uFile) => uFile.file.name).join(", ")}>
            <span className="badge badge-error border-base-100 border-3">
              <b>{userFiles.length}</b>
            </span>
          </span>
          {/* File count button */}
          <span className="indicator-item indicator-top indicator-start">
            <span
              className="badge badge-error border-base-100 border-3"
              onClick={() => {
                posthog.capture("files_cleared", { file_count: userFiles.length });
                void clear().then(() => {
                  setUserFiles([]);
                  setStatusMessage("");
                });
              }}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={3}
                stroke="currentColor"
                className="size-4"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </span>
          </span>
        </>
      )}
      {/* The actual upload button */}
      <button
        onClick={() => {
          inputRef.current?.click();
          setStatusMessage("");
        }}
        className={cn("btn btn-lg md:btn-xl btn-warning indicator", { "btn-disabled": progress !== 0 })}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={2}
          stroke="currentColor"
          className={cn("size-6", { "opacity-0": progress > 0 })}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m6.75 12-3-3m0 0-3 3m3-3v6m-1.5-15H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
          />
        </svg>
        <span className={cn({ "opacity-0": progress > 0 })}>Upload clips</span>
        {/* Progress bar */}
        {progress > 0 && (
          <span className="indicator-item indicator-center indicator-middle flex w-[calc(100%-1rem)]">
            <progress
              value={progress}
              className="progress progress-warning w-full [&::-moz-progress-bar]:transition-none [&::-webkit-progress-value]:transition-none"
            ></progress>
          </span>
        )}
      </button>
      {/* Invisible input that triggers the file popup */}
      <input
        accept="video/mp4, video/quicktime, video/webm, video/x-matroska, video/ogg, .mp4, .m4v, .mov, .webm, .mkv, .ogv"
        type="file"
        multiple
        ref={inputRef}
        className="hidden"
        onChange={(e) => {
          void handleFileChange(e)
            .catch((error: unknown) => {
              setStatusMessage(String(error));
              void captureUploadFailure(error);
            })
            .finally(() => {
              setProgress(0);
            });
        }}
      ></input>
      {/* Go button */}
      {userFiles.length >= 2 && (
        <button
          className="btn btn-lg md:btn-xl btn-warning btn-soft"
          onClick={() => {
            posthog.capture("comparison_started", { file_count: userFiles.length });
            window.dispatchEvent(new Event("files-ready-for-compare"));
            void navigate("/compare/start-frame");
          }}
        >
          Go
        </button>
      )}
    </div>
  );
}
