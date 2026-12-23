"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PhraizAppHeader } from "@/components/layout/PhraizAppHeader";
import { QuotaStatusBar, type PlanTier } from "@/components/ai/QuotaStatusBar";
import { LeftPdfSummaryPane } from "@/components/canvas/LeftPdfSummaryPane";
import { CenterEditorPane } from "@/components/canvas/CenterEditorPane";
import { RightCitationPane } from "@/components/canvas/RightCitationPane";
import { getWorkspaceHeaders } from "@/lib/workspaceApi";
import { WORKSPACE_CHANGED_EVENT } from "@/lib/guestSession";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";
const DRAFT_STORAGE_KEY = "phraiz_canvas_draft_v1";

function WorkspaceContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const itemIdParam = searchParams.get("itemId");

  const [activeItemId, setActiveItemId] = useState<number | null>(null);
  const [title, setTitle] = useState("새 학술 초안");
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [content, setContent] = useState("");
  const [tier, setTier] = useState<PlanTier>("PRO");
  const [quotaRefresh, setQuotaRefresh] = useState(0);
  const [resetNonce, setResetNonce] = useState(0);
  const [saveMessage, setSaveMessage] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);
  const [showReloadModal, setShowReloadModal] = useState(false);

  const editorRef = useRef<HTMLTextAreaElement>(null);
  const allowReloadRef = useRef(false);
  const isHydratingRef = useRef(false);

  const hasContent = content.trim().length > 0;

  const handleStartEditTitle = () => {
    setDraftTitle(title);
    setIsEditingTitle(true);
  };

  const handleConfirmEditTitle = async () => {
    const trimmed = draftTitle.trim() || "새 학술 초안";
    setTitle(trimmed);
    setIsEditingTitle(false);

    if (activeItemId) {
      try {
        await fetch(`${API_BASE}/api/v2/workspace/items/${activeItemId}`, {
          method: "PATCH",
          headers: getWorkspaceHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ title: trimmed }),
        });
        window.dispatchEvent(new Event(WORKSPACE_CHANGED_EVENT));
      } catch {
        // 네트워크 오류 시 로컬 제목은 유지
      }
    }
  };

  // 임시 저장된 초안 복원 (itemId로 히스토리를 여는 경우가 아닐 때)
  useEffect(() => {
    if (itemIdParam) return;
    try {
      const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as { title?: string; content?: string };
      if (typeof saved.content === "string" && saved.content.trim()) {
        isHydratingRef.current = true;
        if (typeof saved.title === "string" && saved.title.trim()) {
          setTitle(saved.title);
        }
        setContent(saved.content);
        setSaveMessage({ text: "임시 저장된 초안을 불러왔습니다." });
        setTimeout(() => setSaveMessage(null), 2500);
      }
    } catch {
      // ignore invalid storage
    }
  }, [itemIdParam]);

  useEffect(() => {
    if (!itemIdParam) return;
    fetch(`${API_BASE}/api/v2/workspace/items`, {
      headers: getWorkspaceHeaders(),
    })
      .then((r) => (r.ok ? r.json() : []))
      .then(
        (
          items: Array<{ id: number; title: string; outputPayload: string }>,
        ) => {
          const found = items.find((it) => String(it.id) === itemIdParam);
          if (found) {
            isHydratingRef.current = true;
            setActiveItemId(found.id);
            setTitle(found.title);
            setContent(found.outputPayload);
          }
        },
      )
      .catch(() => {});
  }, [itemIdParam]);

  const persistCanvasItem = useCallback(
    async (silent = false) => {
      if (!content.trim()) return;
      if (!silent) setSaveMessage(null);
      try {
        const cleanTitle = title.trim() || "제목 없는 초안";
        if (activeItemId !== null) {
          const res = await fetch(
            `${API_BASE}/api/v2/workspace/items/${activeItemId}`,
            {
              method: "PATCH",
              headers: getWorkspaceHeaders({
                "Content-Type": "application/json",
              }),
              body: JSON.stringify({
                title: cleanTitle,
                outputPayload: content,
              }),
            },
          );
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        } else {
          const res = await fetch(`${API_BASE}/api/v2/workspace/items`, {
            method: "POST",
            headers: getWorkspaceHeaders({
              "Content-Type": "application/json",
            }),
            body: JSON.stringify({
              itemType: "PARAPHRASE",
              title: cleanTitle,
              inputPayload: "Unified Canvas Draft",
              outputPayload: content,
              modelUsed: "unified-canvas",
            }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const created = (await res.json()) as { id?: number };
          if (typeof created.id === "number") {
            setActiveItemId(created.id);
          }
        }
        window.localStorage.removeItem(DRAFT_STORAGE_KEY);
        if (!silent) {
          setSaveMessage({
            text: "통합 DB(workspace_items)에 저장되었습니다.",
          });
          setTimeout(() => setSaveMessage(null), 2500);
        }
      } catch (err) {
        if (!silent) {
          setSaveMessage({
            text: `저장에 실패했습니다 (${(err as Error).message || "네트워크 오류"}).`,
            isError: true,
          });
        }
      }
    },
    [activeItemId, title, content],
  );

  // 본문/제목 변경 시 통합 캔버스 히스토리 자동 저장 (디바운스)
  useEffect(() => {
    if (!content.trim()) return;
    if (isHydratingRef.current) {
      isHydratingRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void persistCanvasItem(true);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [content, title, persistCanvasItem]);

  // F5 / Ctrl+R / Cmd+R 새로고침 시 가운데 경고 모달
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!hasContent) return;
      const isReloadKey =
        e.key === "F5" ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r");
      if (isReloadKey) {
        e.preventDefault();
        setShowReloadModal(true);
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasContent || allowReloadRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [hasContent]);

  const handleConfirmReload = () => {
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    allowReloadRef.current = true;
    setShowReloadModal(false);
    window.location.reload();
  };

  const handleCancelReloadAndSaveDraft = () => {
    try {
      window.localStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({ title, content, savedAt: Date.now() }),
      );
      setSaveMessage({ text: "현재 작업 내용이 임시 저장되었습니다." });
      setTimeout(() => setSaveMessage(null), 2500);
    } catch {
      setSaveMessage({ text: "임시 저장에 실패했습니다.", isError: true });
    }
    setShowReloadModal(false);
  };

  const insertAtCursor = (snippet: string) => {
    const cleanSnippet = snippet.trim();
    if (!cleanSnippet) return;

    if (!content.trim()) {
      setContent(cleanSnippet);
      requestAnimationFrame(() => {
        const el = editorRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(cleanSnippet.length, cleanSnippet.length);
      });
      return;
    }

    const el = editorRef.current;
    if (!el) {
      setContent((prev) => `${prev.trimEnd()}\n\n${cleanSnippet}`);
      return;
    }

    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const prevScrollTop = el.scrollTop;
    const prevWindowY = window.scrollY;

    const before = content.slice(0, start);
    const after = content.slice(end);
    const prefix = before.length === 0 || before.endsWith("\n") ? "" : "\n\n";
    const suffix = after.length === 0 || after.startsWith("\n") ? "" : "\n\n";

    const next = `${before}${prefix}${cleanSnippet}${suffix}${after}`;
    setContent(next);

    const nextCursor = before.length + prefix.length + cleanSnippet.length;
    requestAnimationFrame(() => {
      el.focus({ preventScroll: true });
      el.setSelectionRange(nextCursor, nextCursor);
      el.scrollTop = prevScrollTop;
      window.scrollTo({
        top: prevWindowY,
        behavior: "instant" as ScrollBehavior,
      });
    });
  };

  const appendReference = (fullCitation: string) => {
    setContent((prev) => {
      if (prev.includes(fullCitation)) return prev;
      if (!prev.trim()) return `## References\n\n- ${fullCitation}`;
      if (prev.includes("## References")) {
        return `${prev.trimEnd()}\n- ${fullCitation}`;
      }
      return `${prev.trimEnd()}\n\n## References\n\n- ${fullCitation}`;
    });
  };

  const handleNewDraft = () => {
    if (
      hasContent &&
      !window.confirm("현재 에디터 내용을 비우고 새 글을 시작할까요?")
    ) {
      return;
    }
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    setActiveItemId(null);
    setTitle("새 학술 초안");
    setContent("");
    setSaveMessage(null);
    setResetNonce((n) => n + 1);
    if (itemIdParam) {
      router.replace("/workspace", { scroll: false });
    }
    requestAnimationFrame(() => editorRef.current?.focus());
  };

  const handleExportMarkdown = () => {
    if (!hasContent) return;
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.trim() || "phraiz-draft"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <PhraizAppHeader
        onLoadHistoryItem={(item) => {
          isHydratingRef.current = true;
          setActiveItemId(item.id);
          setTitle(item.title);
          setContent(item.outputPayload);
        }}
      />

      <main className="p-4 pb-14 md:p-6 md:pb-20">
        <div className="mx-auto max-w-[1600px] space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded-md bg-violet-700 px-2.5 py-1 text-xs font-bold text-white">
                  Phraiz Canvas
                </span>

                {isEditingTitle ? (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <input
                      type="text"
                      value={draftTitle}
                      autoFocus
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          void handleConfirmEditTitle();
                        } else if (e.key === "Escape") {
                          setIsEditingTitle(false);
                        }
                      }}
                      className="w-56 max-w-full rounded-lg border border-violet-400 bg-white px-2.5 py-1 text-sm font-bold text-slate-900 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleConfirmEditTitle()}
                      className="shrink-0 rounded-lg bg-violet-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-800"
                    >
                      수정 완료
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingTitle(false)}
                      className="shrink-0 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      취소
                    </button>
                  </div>
                ) : (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <h1 className="truncate text-base font-bold text-slate-900">
                      {title}
                    </h1>
                    <button
                      type="button"
                      title="제목 수정"
                      aria-label="제목 수정"
                      onClick={handleStartEditTitle}
                      className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                    >
                      <svg
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        className="h-3.5 w-3.5"
                      >
                        <path
                          d="M11.5 2.5a1.4 1.4 0 0 1 2 2L5.5 12.5l-3 .75.75-3 8.25-7.75Z"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {saveMessage && (
                  <span
                    className={`text-xs font-medium ${
                      saveMessage.isError ? "text-red-600" : "text-emerald-700"
                    }`}
                  >
                    {saveMessage.text}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleNewDraft}
                  className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 transition hover:bg-violet-100"
                >
                  + 새 글
                </button>
                <button
                  type="button"
                  onClick={handleExportMarkdown}
                  disabled={!hasContent}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  .md 내보내기
                </button>
                <button
                  type="button"
                  onClick={() => void persistCanvasItem(false)}
                  disabled={!hasContent}
                  className="rounded-lg bg-slate-950 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-slate-950"
                >
                  워크스페이스 저장
                </button>
              </div>
            </div>

            <QuotaStatusBar
              tier={tier}
              onChangeTier={setTier}
              refreshTrigger={quotaRefresh}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:min-h-[calc(100vh-240px)] lg:grid-cols-12 lg:items-stretch">
            <div className="flex flex-col lg:col-span-3">
              <LeftPdfSummaryPane
                key={`left-${resetNonce}`}
                tier={tier}
                onQuotaUpdated={() => setQuotaRefresh((n) => n + 1)}
                onInsertToEditor={insertAtCursor}
              />
            </div>

            <div className="flex flex-col lg:col-span-6">
              <CenterEditorPane
                key={`center-${resetNonce}`}
                content={content}
                onChangeContent={setContent}
                tier={tier}
                onQuotaUpdated={() => setQuotaRefresh((n) => n + 1)}
                editorRef={editorRef}
              />
            </div>

            <div className="flex flex-col lg:col-span-3">
              <RightCitationPane
                key={`right-${resetNonce}`}
                onInsertInText={insertAtCursor}
                onAppendReference={appendReference}
              />
            </div>
          </div>
        </div>
      </main>

      {showReloadModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4 backdrop-blur-[1px]"
          onClick={handleCancelReloadAndSaveDraft}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-100 text-sm font-bold text-amber-700">
                !
              </span>
              <h3 className="text-base font-bold text-slate-900">
                페이지를 새로고침할까요?
              </h3>
            </div>

            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-600">
              {
                "작성 중인 내용이 있습니다.\n확인을 누르면 새로고침되고, 취소를 누르면 현재 내용이 임시 저장됩니다."
              }
            </p>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelReloadAndSaveDraft}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleConfirmReload}
                className="rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-800"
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

export default function UnifiedWorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
          로딩 중...
        </div>
      }
    >
      <WorkspaceContent />
    </Suspense>
  );
}
