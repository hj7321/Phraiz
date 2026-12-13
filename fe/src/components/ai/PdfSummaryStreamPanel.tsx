"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { useSearchParams } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useAiStream } from "@/hooks/useAiStream";
import { getWorkspaceHeaders, saveWorkspaceHistory } from "@/lib/workspaceApi";

type SummaryMode =
  | "one-line"
  | "bullet"
  | "academic-abstract"
  | "keyword"
  | "section";

type InputType = "pdf" | "text";

interface TextSummaryPayload {
  text: string;
  mode: SummaryMode;
}

const SUMMARY_MODES: { id: SummaryMode; label: string }[] = [
  { id: "bullet", label: "핵심 불릿" },
  { id: "academic-abstract", label: "학술 초록" },
  { id: "section", label: "섹션별 요약" },
  { id: "keyword", label: "키워드 정리" },
  { id: "one-line", label: "한 줄 요약" },
];

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";

function getInvalidSummaryInputMessage(raw: string): string | null {
  const trimmed = raw.trim();
  const meaningfulChars = trimmed.match(/[가-힣a-zA-Z]/g) ?? [];

  if (meaningfulChars.length < 10) {
    return "요약할 본문 내용이 충분하지 않습니다.\n자음·모음만 있거나 너무 짧은 내용 대신 요약할 본문을\n입력해 주세요.";
  }

  return null;
}

function isSummaryRefusalOutput(output: string): boolean {
  return (
    output.includes("요약할 내용이 확인되지 않았습니다") ||
    output.includes("본문 텍스트를 붙여넣어 주세요") ||
    output.includes("요약할 수 있는 내용이")
  );
}

export function PdfSummaryStreamPanel({
  accessToken,
  tier = "PRO",
  onQuotaUpdated,
}: {
  accessToken?: string;
  tier?: "FREE" | "PRO";
  onQuotaUpdated?: () => void;
}) {
  const searchParams = useSearchParams();
  const itemIdParam = searchParams.get("itemId");

  const [inputType, setInputType] = useState<InputType>("pdf");
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState("");
  const [restoredFileName, setRestoredFileName] = useState<string | null>(null);
  const [restoredOutput, setRestoredOutput] = useState("");
  const [restoredSourceType, setRestoredSourceType] =
    useState<InputType | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [mode, setMode] = useState<SummaryMode>("bullet");
  const [viewMode, setViewMode] = useState<"markdown" | "raw">("markdown");
  const [modalMessage, setModalMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // 현재 입력+모드 조합으로 이미 요약을 마쳤는지 추적 (중복 요청 방지)
  const [completedKey, setCompletedKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const pdfStream = useAiStream<FormData>("/api/v2/ai/summary/pdf/stream");
  const textStream = useAiStream<TextSummaryPayload>(
    "/api/v2/ai/summary/stream",
  );

  const activeStream = inputType === "pdf" ? pdfStream : textStream;
  const { output, isStreaming, error, meta, stop } = activeStream;
  const resetAll = () => {
    pdfStream.reset();
    textStream.reset();
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const visibleRestoredOutput =
    restoredSourceType === inputType ? restoredOutput : "";
  const activeOutput = output || visibleRestoredOutput;

  const currentRunKey =
    inputType === "pdf"
      ? file
        ? `pdf:${file.name}:${file.size}:${mode}`
        : null
      : rawText.trim()
        ? `text:${mode}:${rawText}`
        : null;

  const isAlreadySummarized =
    !isStreaming &&
    Boolean(activeOutput) &&
    ((currentRunKey !== null && completedKey === currentRunKey) ||
      (inputType === "pdf" && file === null && visibleRestoredOutput !== ""));

  // 히스토리에서 요약 항목을 클릭해 넘어온 경우 복원
  useEffect(() => {
    if (!itemIdParam) return;
    fetch(`${API_BASE}/api/v2/workspace/items?type=SUMMARY`, {
      headers: getWorkspaceHeaders(),
    })
      .then((r) => (r.ok ? r.json() : []))
      .then(
        (
          items: Array<{
            id: number;
            title: string;
            inputPayload: string;
            outputPayload: string;
            modelUsed?: string;
          }>,
        ) => {
          const found = items.find((it) => String(it.id) === itemIdParam);
          if (!found) return;
          resetAll();
          setFile(null);
          setCopied(false);

          const modeMatch = found.inputPayload?.match(/\(([^)]+)\)$/)?.[1] as
            | SummaryMode
            | undefined;
          const resolvedMode =
            modeMatch && SUMMARY_MODES.some((m) => m.id === modeMatch)
              ? modeMatch
              : "academic-abstract";
          setMode(resolvedMode);

          const rawInput = found.inputPayload
            ? found.inputPayload.replace(/\s*\([^)]+\)$/, "")
            : "";

          const isPdfHistory =
            found.modelUsed === "summary-pdf" ||
            rawInput.toLowerCase().endsWith(".pdf");

          if (isPdfHistory) {
            setInputType("pdf");
            setRawText("");
            setRestoredFileName(found.title);
            setRestoredSourceType("pdf");
          } else {
            const restoredText = rawInput || found.title;
            setInputType("text");
            setRawText(restoredText);
            setRestoredFileName(null);
            setRestoredSourceType("text");
            setCompletedKey(`text:${resolvedMode}:${restoredText}`);
          }

          setRestoredOutput(found.outputPayload);
        },
      )
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemIdParam]);

  const prevStreaming = useRef(false);
  useEffect(() => {
    if (prevStreaming.current && !isStreaming && output && !error) {
      if (isSummaryRefusalOutput(output)) {
        setModalMessage(
          "요약할 내용이 확인되지 않았습니다.\n본문 텍스트를 다시 확인해 주세요.",
        );
        resetAll();
        prevStreaming.current = isStreaming;
        return;
      }

      if (inputType === "pdf" && file) {
        setCompletedKey(`pdf:${file.name}:${file.size}:${mode}`);
        void saveWorkspaceHistory({
          itemType: "SUMMARY",
          title: file.name,
          inputPayload: `${file.name} (${mode})`,
          outputPayload: output,
          modelUsed: meta?.model ?? "summary-pdf",
          tokensUsed: meta?.usage?.total_tokens,
        });
      } else if (inputType === "text" && rawText.trim()) {
        setCompletedKey(`text:${mode}:${rawText}`);
        const trimmed = rawText.trim();
        void saveWorkspaceHistory({
          itemType: "SUMMARY",
          title: trimmed.length > 40 ? `${trimmed.slice(0, 40)}...` : trimmed,
          inputPayload: `${trimmed} (${mode})`,
          outputPayload: output,
          modelUsed: meta?.model ?? "summary-text",
          tokensUsed: meta?.usage?.total_tokens,
        });
      }
    }
    prevStreaming.current = isStreaming;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStreaming, output, error, inputType, file, rawText, mode, meta]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || inputType !== "text") return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 360)}px`;
  }, [rawText, inputType]);

  const selectPdfFile = (candidate: File | null) => {
    if (!candidate) return;
    const isPdf =
      candidate.type === "application/pdf" ||
      candidate.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      setFileError("PDF 형식의 파일만 첨부할 수 있습니다.");
      return;
    }
    if (candidate.size > 20 * 1024 * 1024) {
      setFileError("PDF 파일은 최대 20MB까지 업로드할 수 있습니다.");
      return;
    }
    setFileError(null);
    setFile(candidate);
    setRestoredFileName(null);
    setRestoredOutput("");
    setCompletedKey(null);
    setCopied(false);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    selectPdfFile(dropped);
  };

  const handleCopyOutput = async () => {
    if (!activeOutput) return;
    try {
      await navigator.clipboard.writeText(activeOutput);
      setCopied(true);
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1800);
    } catch {
      // 클립보드 권한이 거부된 경우 조용히 무시
    }
  };

  const handleSubmit = () => {
    if (isStreaming || isAlreadySummarized) return;
    setCopied(false);
    if (inputType === "pdf") {
      if (!file) return;
      setRestoredOutput("");
      const formData = new FormData();
      formData.append("file", file);
      formData.append("mode", mode);
      void pdfStream.start(
        formData,
        accessToken,
        { "X-Plan-Tier": tier },
        onQuotaUpdated,
      );
    } else {
      if (!rawText.trim()) return;
      const invalidReason = getInvalidSummaryInputMessage(rawText);
      if (invalidReason) {
        setModalMessage(invalidReason);
        return;
      }
      setRestoredOutput("");
      void textStream.start(
        { text: rawText, mode },
        accessToken,
        { "X-Plan-Tier": tier },
        onQuotaUpdated,
      );
    }
  };

  const canSubmit =
    inputType === "pdf" ? Boolean(file) : Boolean(rawText.trim());

  return (
    <div className="w-full space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="flex flex-wrap gap-2">
          {SUMMARY_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                mode === m.id
                  ? "bg-teal-600 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => {
                setInputType("pdf");
                setCopied(false);
              }}
              className={`rounded px-2.5 py-1 transition ${
                inputType === "pdf"
                  ? "bg-white font-semibold text-slate-950 shadow-sm"
                  : "font-medium text-slate-500 hover:text-slate-800"
              }`}
            >
              PDF 업로드
            </button>
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => {
                setInputType("text");
                setCopied(false);
              }}
              className={`rounded px-2.5 py-1 transition ${
                inputType === "text"
                  ? "bg-white font-semibold text-slate-950 shadow-sm"
                  : "font-medium text-slate-500 hover:text-slate-800"
              }`}
            >
              텍스트 직접 입력
            </button>
          </div>

          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode("markdown")}
              className={`rounded px-2.5 py-1 transition ${
                viewMode === "markdown"
                  ? "bg-white font-semibold text-slate-950 shadow-sm"
                  : "font-medium text-slate-500 hover:text-slate-800"
              }`}
            >
              마크다운 뷰어
            </button>
            <button
              type="button"
              onClick={() => setViewMode("raw")}
              className={`rounded px-2.5 py-1 transition ${
                viewMode === "raw"
                  ? "bg-white font-semibold text-slate-950 shadow-sm"
                  : "font-medium text-slate-500 hover:text-slate-800"
              }`}
            >
              원문(Raw)
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-medium text-slate-500">
          {inputType === "pdf" ? "PDF 첨부" : "내용 입력"}
        </div>

        {inputType === "pdf" ? (
          /* 드래그 앤 드롭 + 클릭 가능한 중앙 정렬 업로드 박스 */
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`flex min-h-[148px] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-6 text-center transition ${
              isDragging
                ? "border-teal-500 bg-teal-50/70"
                : "border-slate-300 bg-slate-50 hover:border-teal-400 hover:bg-slate-100/70"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => selectPdfFile(e.target.files?.[0] ?? null)}
              className="hidden"
            />

            <span className="rounded-md bg-white px-3.5 py-1.5 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200">
              {file || restoredFileName
                ? "다른 PDF 파일 선택"
                : "PDF 파일 선택 또는 여기로 드래그"}
            </span>

            <p className="mt-2.5 text-xs text-slate-500">
              최대 20MB PDF · PDFBox 텍스트 추출 없이 Gemini 2.5 Flash가
              표·수식·2단 레이아웃을 직접 읽습니다.
            </p>

            {file && (
              <p className="mt-2 rounded-full bg-teal-100 px-3 py-1 text-xs font-semibold text-teal-800">
                첨부됨: {file.name} ({(file.size / 1024 / 1024).toFixed(2)} MB)
              </p>
            )}

            {!file && restoredFileName && (
              <p className="mt-2 rounded-full bg-slate-200 px-3 py-1 text-xs font-semibold text-slate-700">
                히스토리에서 불러온 파일: {restoredFileName} (모드 변경 후
                재요약하려면 파일을 다시 첨부하세요)
              </p>
            )}

            {fileError && (
              <p className="mt-2 text-xs font-medium text-red-600">
                {fileError}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <textarea
              ref={textareaRef}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setCompletedKey(null);
                setCopied(false);
              }}
              placeholder="요약할 논문 본문이나 기사 내용을 복사해 붙여넣으세요."
              className="min-h-[148px] max-h-[360px] w-full resize-none overflow-y-auto rounded-lg border border-slate-300 bg-white p-4 text-sm leading-relaxed focus:border-teal-500 focus:outline-none"
            />
            <div className="flex justify-end text-xs text-slate-500">
              {rawText.replace(/\s/g, "").length.toLocaleString()}자 /{" "}
              {rawText.length.toLocaleString()}자(공백포함)
            </div>
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-medium text-slate-500">요약 결과</div>
        <div className="min-h-[260px] rounded-lg border border-slate-200 bg-white p-6 text-sm leading-relaxed text-slate-900">
          {!activeOutput ? (
            <span className="text-slate-400">
              {isStreaming
                ? "AI가 문서를 분석해 실시간 요약 중입니다..."
                : inputType === "pdf"
                  ? "PDF 요약 결과가 표시됩니다."
                  : "텍스트 요약 결과가 표시됩니다."}
            </span>
          ) : viewMode === "raw" ? (
            <pre className="whitespace-pre-wrap font-mono text-xs text-slate-800">
              {activeOutput}
            </pre>
          ) : (
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                h1: ({ children }) => (
                  <h1 className="mb-3 mt-4 text-xl font-bold text-slate-900">
                    {children}
                  </h1>
                ),
                h2: ({ children }) => (
                  <h2 className="mb-2 mt-5 border-b border-slate-200 pb-1 text-lg font-bold text-slate-900">
                    {children}
                  </h2>
                ),
                h3: ({ children }) => (
                  <h3 className="mb-1.5 mt-4 text-base font-semibold text-slate-800">
                    {children}
                  </h3>
                ),
                p: ({ children }) => (
                  <p className="mb-3 leading-7 text-slate-800">{children}</p>
                ),
                ul: ({ children }) => (
                  <ul className="mb-3 list-disc space-y-1 pl-5 text-slate-800">
                    {children}
                  </ul>
                ),
                ol: ({ children }) => (
                  <ol className="mb-3 list-decimal space-y-1 pl-5 text-slate-800">
                    {children}
                  </ol>
                ),
                li: ({ children }) => <li className="leading-6">{children}</li>,
                strong: ({ children }) => (
                  <strong className="font-semibold text-slate-900">
                    {children}
                  </strong>
                ),
                hr: () => <hr className="my-4 border-slate-200" />,
                table: ({ children }) => (
                  <div className="my-4 overflow-x-auto">
                    <table className="w-full border-collapse border border-slate-300 text-xs">
                      {children}
                    </table>
                  </div>
                ),
                thead: ({ children }) => (
                  <thead className="bg-slate-100">{children}</thead>
                ),
                th: ({ children }) => (
                  <th className="border border-slate-300 px-3 py-2 text-left font-semibold text-slate-900">
                    {children}
                  </th>
                ),
                td: ({ children }) => (
                  <td className="border border-slate-300 px-3 py-2 text-slate-700">
                    {children}
                  </td>
                ),
                code: ({ children }) => (
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-teal-800">
                    {children}
                  </code>
                ),
              }}
            >
              {activeOutput}
            </ReactMarkdown>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex items-center justify-between">
        <div className="text-xs text-slate-500">
          {meta && (
            <span>
              모델: {meta.model} · 지연: {(meta.latencyMs / 1000).toFixed(2)}s
              {meta.usage?.total_tokens
                ? ` · 토큰: ${meta.usage.total_tokens}`
                : ""}
            </span>
          )}
        </div>

        <div className="flex gap-2">
          {activeOutput && !isStreaming && (
            <button
              type="button"
              onClick={() => void handleCopyOutput()}
              className={`rounded-md border px-3 py-2 text-sm transition ${
                copied
                  ? "border-teal-300 bg-teal-50 font-medium text-teal-700"
                  : "border-slate-300 text-slate-700 hover:bg-slate-50"
              }`}
            >
              {copied ? "복사됨" : "결과 복사"}
            </button>
          )}
          {isStreaming ? (
            <button
              type="button"
              onClick={stop}
              className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white"
            >
              요약 중단
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!canSubmit || isAlreadySummarized}
              className="rounded-md bg-teal-600 px-4 py-2 text-sm font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isAlreadySummarized
                ? "요약 완료"
                : inputType === "pdf"
                  ? "Gemini PDF 요약 시작"
                  : "텍스트 요약 시작"}
            </button>
          )}
        </div>
      </div>

      {modalMessage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4 backdrop-blur-[1px]"
          onClick={() => setModalMessage(null)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-100 text-sm font-bold text-amber-700">
                !
              </span>
              <h3 className="text-base font-bold text-slate-900">
                입력을 확인해 주세요
              </h3>
            </div>

            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-600">
              {modalMessage}
            </p>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setModalMessage(null)}
                className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-700"
              >
                확인
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
