"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { WORKSPACE_CHANGED_EVENT } from "@/lib/guestSession";
import { getWorkspaceHeaders } from "@/lib/workspaceApi";

type ItemType = "PARAPHRASE" | "SUMMARY" | "CITATION";

interface Folder {
  id: number;
  name: string;
  itemCount: number;
}

export interface HistoryItem {
  id: number;
  folderId: number | null;
  itemType: ItemType;
  title: string;
  inputPayload?: string;
  outputPayload: string;
  modelUsed?: string;
  createdAt: string;
}

type ConfirmTarget =
  | { type: "folder"; folder: Folder }
  | { type: "item"; item: HistoryItem; displayTitle: string };

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";

const PARAPHRASE_MODE_LABELS: Record<string, string> = {
  standard: "표준",
  academic: "학술적",
  fluency: "유창성",
  creative: "창의적",
  experimental: "실험적",
};

const SUMMARY_MODE_LABELS: Record<string, string> = {
  bullet: "핵심 불릿",
  "academic-abstract": "학술 초록",
  section: "섹션별 요약",
  keyword: "키워드 정리",
  "one-line": "한 줄 요약",
};

const CITATION_STYLE_LABELS: Record<string, string> = {
  apa: "APA",
  mla: "MLA",
  chicago: "Chicago",
  ieee: "IEEE",
  bibtex: "BibTeX",
};

function getSubChips(item: HistoryItem): string[] {
  if (item.modelUsed === "unified-canvas") return [];

  if (item.itemType === "PARAPHRASE") {
    const chips: string[] = [];
    if (item.inputPayload) {
      try {
        const parsed = JSON.parse(item.inputPayload) as {
          mode?: string;
          strengthLevel?: number;
        };
        if (parsed.mode) {
          chips.push(PARAPHRASE_MODE_LABELS[parsed.mode] ?? parsed.mode);
        }
        if (typeof parsed.strengthLevel === "number") {
          chips.push(`${parsed.strengthLevel}단계`);
        }
        if (chips.length > 0) return chips;
      } catch {
        // 기존 일반 텍스트 형식 하위 호환
      }
    }
    const stepMatch = item.title.match(/^\[(\d+단계)\]/);
    if (stepMatch) chips.push(stepMatch[1]);
    return chips;
  }

  if (item.itemType === "SUMMARY") {
    const modeMatch = item.inputPayload?.match(/\(([^)]+)\)$/)?.[1];
    if (modeMatch) {
      return [SUMMARY_MODE_LABELS[modeMatch] ?? modeMatch];
    }
    return [];
  }

  if (item.itemType === "CITATION") {
    if (item.inputPayload) {
      try {
        const parsed = JSON.parse(item.inputPayload) as {
          style?: string;
          format?: string;
        };
        const rawStyle = (parsed.style ?? parsed.format ?? "").toLowerCase();
        if (rawStyle && CITATION_STYLE_LABELS[rawStyle]) {
          return [CITATION_STYLE_LABELS[rawStyle]];
        }
      } catch {
        // 문자열 형태 inputPayload 처리
      }
      const parenMatch = item.inputPayload.match(/\(([^)]+)\)$/)?.[1];
      if (parenMatch) {
        const key = parenMatch.trim().toLowerCase();
        if (CITATION_STYLE_LABELS[key]) return [CITATION_STYLE_LABELS[key]];
      }
      const lower = item.inputPayload.toLowerCase();
      for (const [key, label] of Object.entries(CITATION_STYLE_LABELS)) {
        if (lower.includes(key)) return [label];
      }
    }
    const trimmedOutput = item.outputPayload.trim();
    if (trimmedOutput.startsWith("@")) return ["BibTeX"];
    if (/^\[\d+\]/.test(trimmedOutput)) return ["IEEE"];
  }

  return [];
}

function getBadgeInfo(item: HistoryItem): {
  label: string;
  style: string;
  actionLabel: string;
  targetUrl: string;
} {
  if (item.modelUsed === "unified-canvas") {
    return {
      label: "통합 캔버스",
      style: "bg-violet-50 text-violet-700",
      actionLabel: "통합 캔버스에서 열기",
      targetUrl: `/workspace?itemId=${item.id}`,
    };
  }
  switch (item.itemType) {
    case "SUMMARY":
      return {
        label: "내용 요약",
        style: "bg-teal-50 text-teal-700",
        actionLabel: "내용 요약에서 열기",
        targetUrl: `/ai-stream-test?tab=pdf&itemId=${item.id}`,
      };
    case "CITATION":
      return {
        label: "인용",
        style: "bg-amber-50 text-amber-800",
        actionLabel: "인용 생성에서 열기",
        targetUrl: `/ai-stream-test?tab=citation&itemId=${item.id}`,
      };
    default:
      return {
        label: "패러프레이징",
        style: "bg-blue-50 text-blue-700",
        actionLabel: "패러프레이징에서 열기",
        targetUrl: `/ai-stream-test?tab=paraphrase&itemId=${item.id}`,
      };
  }
}

export function HistoryDrawer({
  open,
  onClose,
  onSelectItem,
}: {
  open: boolean;
  onClose: () => void;
  onSelectItem?: (item: HistoryItem) => void;
}) {
  const router = useRouter();
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);

  const [folders, setFolders] = useState<Folder[]>([]);
  const [allItems, setAllItems] = useState<HistoryItem[]>([]);
  const [folderId, setFolderId] = useState<number | null>(null);
  const [newFolder, setNewFolder] = useState("");
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const [moveOpenId, setMoveOpenId] = useState<number | null>(null);

  const [isManagingFolders, setIsManagingFolders] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<number | null>(null);
  const [editingFolderName, setEditingFolderName] = useState("");
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  const [editingItemTitle, setEditingItemTitle] = useState("");

  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(
    null,
  );
  const [isDeleting, setIsDeleting] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const loadData = useCallback(async (retry = true) => {
    setIsLoading(true);
    setLoadError(false);
    try {
      const headers = getWorkspaceHeaders();
      const [fRes, iRes] = await Promise.all([
        fetch(`${API_BASE}/api/v2/workspace/folders`, {
          headers,
          cache: "no-store",
        }),
        fetch(`${API_BASE}/api/v2/workspace/items`, {
          headers,
          cache: "no-store",
        }),
      ]);

      if (!fRes.ok || !iRes.ok) {
        throw new Error("workspace fetch failed");
      }

      setFolders((await fRes.json()) as Folder[]);
      setAllItems((await iRes.json()) as HistoryItem[]);
    } catch {
      if (retry) {
        window.setTimeout(() => {
          void loadData(false);
        }, 700);
        return;
      }
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // 첫 진입 시 백그라운드에서 미리 한 번 불러오기
  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (open) {
      setMounted(true);
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    } else {
      setVisible(false);
      const timer = window.setTimeout(() => {
        setMounted(false);
      }, 280);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    if (open) {
      void loadData();
    } else {
      setOpenMenuId(null);
      setMoveOpenId(null);
      setIsManagingFolders(false);
      setEditingFolderId(null);
      setEditingItemId(null);
      setConfirmTarget(null);
    }
  }, [open, loadData]);

  useEffect(() => {
    const handleWorkspaceChange = () => {
      setFolderId(null);
      void loadData();
    };
    window.addEventListener(WORKSPACE_CHANGED_EVENT, handleWorkspaceChange);
    return () =>
      window.removeEventListener(
        WORKSPACE_CHANGED_EVENT,
        handleWorkspaceChange,
      );
  }, [loadData]);

  useEffect(() => {
    if (openMenuId === null) return;
    const closeMenu = () => {
      setOpenMenuId(null);
      setMoveOpenId(null);
    };
    window.addEventListener("click", closeMenu);
    return () => window.removeEventListener("click", closeMenu);
  }, [openMenuId]);

  const handleAddFolder = async () => {
    if (!newFolder.trim()) return;
    await fetch(`${API_BASE}/api/v2/workspace/folders`, {
      method: "POST",
      headers: getWorkspaceHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name: newFolder.trim() }),
    });
    setNewFolder("");
    void loadData();
  };

  const handleRenameFolder = async (targetId: number) => {
    const trimmed = editingFolderName.trim();
    if (!trimmed) {
      setEditingFolderId(null);
      return;
    }
    await fetch(`${API_BASE}/api/v2/workspace/folders/${targetId}`, {
      method: "PATCH",
      headers: getWorkspaceHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name: trimmed }),
    });
    setEditingFolderId(null);
    void loadData();
  };

  const handleRenameItem = async (targetId: number) => {
    const trimmed = editingItemTitle.trim();
    if (!trimmed) {
      setEditingItemId(null);
      return;
    }
    await fetch(`${API_BASE}/api/v2/workspace/items/${targetId}`, {
      method: "PATCH",
      headers: getWorkspaceHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ title: trimmed }),
    });
    setEditingItemId(null);
    void loadData();
  };

  const handleMoveItem = async (
    itemId: number,
    targetFolderId: number | null,
  ) => {
    await fetch(`${API_BASE}/api/v2/workspace/items/${itemId}/move`, {
      method: "PATCH",
      headers: getWorkspaceHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ targetFolderId }),
    });
    setOpenMenuId(null);
    setMoveOpenId(null);
    void loadData();
  };

  const handleConfirmDelete = async () => {
    if (!confirmTarget || isDeleting) return;
    setIsDeleting(true);
    try {
      if (confirmTarget.type === "folder") {
        const targetFolder = confirmTarget.folder;
        await fetch(`${API_BASE}/api/v2/workspace/folders/${targetFolder.id}`, {
          method: "DELETE",
          headers: getWorkspaceHeaders(),
        });
        if (folderId === targetFolder.id) {
          setFolderId(null);
        }
        if (editingFolderId === targetFolder.id) {
          setEditingFolderId(null);
        }
      } else {
        await fetch(
          `${API_BASE}/api/v2/workspace/items/${confirmTarget.item.id}`,
          {
            method: "DELETE",
            headers: getWorkspaceHeaders(),
          },
        );
      }
      setConfirmTarget(null);
      void loadData();
    } finally {
      setIsDeleting(false);
    }
  };

  const visibleItems =
    folderId === null
      ? allItems
      : allItems.filter((item) => item.folderId === folderId);

  if (!mounted) return null;

  return (
    <>
      <div
        className={`fixed inset-0 z-40 flex bg-slate-950/30 backdrop-blur-[1px] transition-opacity duration-300 ${
          visible ? "opacity-100" : "opacity-0"
        }`}
        onClick={onClose}
      >
        <aside
          className={`flex h-full w-80 max-w-[85vw] flex-col border-r border-slate-200 bg-white shadow-2xl transition-transform duration-300 ease-out ${
            visible ? "translate-x-0" : "-translate-x-full"
          }`}
          onClick={(e) => {
            e.stopPropagation();
            if (openMenuId !== null) {
              setOpenMenuId(null);
              setMoveOpenId(null);
            }
          }}
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
            <span className="text-sm font-bold text-slate-950">
              히스토리 · 프로젝트 폴더
            </span>
            <button
              type="button"
              onClick={onClose}
              className="rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
            >
              ✕
            </button>
          </div>

          <div className="border-b border-slate-100 p-3">
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleAddFolder();
                }}
                placeholder="새 폴더 이름..."
                className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:border-violet-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleAddFolder()}
                className="rounded-lg bg-slate-950 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-700"
              >
                추가
              </button>
            </div>

            <div className="mt-2.5 flex items-start justify-between gap-1.5">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setFolderId(null)}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                    folderId === null
                      ? "bg-violet-700 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  전체 ({allItems.length})
                </button>
                {folders.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFolderId(f.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                      folderId === f.id
                        ? "bg-violet-700 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {f.name} ({f.itemCount})
                  </button>
                ))}
              </div>

              {folders.length > 0 && (
                <button
                  type="button"
                  title={
                    isManagingFolders ? "편집 완료" : "폴더 이름 수정·삭제"
                  }
                  aria-label={isManagingFolders ? "편집 완료" : "폴더 관리"}
                  onClick={() => {
                    setIsManagingFolders((v) => !v);
                    setEditingFolderId(null);
                  }}
                  className={`shrink-0 rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
                    isManagingFolders
                      ? "bg-slate-900 text-white"
                      : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  }`}
                >
                  {isManagingFolders ? (
                    "완료"
                  ) : (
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
                  )}
                </button>
              )}
            </div>

            {isManagingFolders && folders.length > 0 && (
              <div className="mt-2.5 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2">
                {folders.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between gap-1.5 text-xs"
                  >
                    {editingFolderId === f.id ? (
                      <>
                        <input
                          type="text"
                          value={editingFolderName}
                          autoFocus
                          onChange={(e) => setEditingFolderName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void handleRenameFolder(f.id);
                            } else if (e.key === "Escape") {
                              setEditingFolderId(null);
                            }
                          }}
                          className="min-w-0 flex-1 rounded border border-violet-400 bg-white px-2 py-1 text-xs focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRenameFolder(f.id)}
                          className="shrink-0 rounded bg-violet-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-violet-700"
                        >
                          저장
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingFolderId(null)}
                          className="shrink-0 rounded px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-200"
                        >
                          취소
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-700">
                          {f.name}{" "}
                          <span className="text-[11px] text-slate-400">
                            ({f.itemCount})
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFolderId(f.id);
                            setEditingFolderName(f.name);
                          }}
                          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-200"
                        >
                          수정
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmTarget({ type: "folder", folder: f })
                          }
                          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-red-600 hover:bg-red-50"
                        >
                          삭제
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {isLoading && allItems.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-400">
                히스토리를 불러오는 중...
              </p>
            ) : loadError && allItems.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-xs text-slate-500">
                  히스토리를 불러오지 못했습니다.
                </p>
                <button
                  type="button"
                  onClick={() => void loadData()}
                  className="mt-2 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  다시 시도
                </button>
              </div>
            ) : visibleItems.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-400">
                저장된 히스토리가 없습니다.
              </p>
            ) : (
              visibleItems.map((item) => {
                const badge = getBadgeInfo(item);
                const subChips = getSubChips(item);
                const displayTitle =
                  item.itemType === "PARAPHRASE" &&
                  item.modelUsed !== "unified-canvas"
                    ? item.title.replace(/^\[\d+단계\]\s*/, "")
                    : item.title;
                const isCanvasItem = item.modelUsed === "unified-canvas";
                const isCanvasOnCanvasPage = onSelectItem && isCanvasItem;
                const isMenuOpen = openMenuId === item.id;
                const isMoveOpen = moveOpenId === item.id;

                return (
                  <div
                    key={item.id}
                    className="group relative rounded-xl border border-slate-200/90 bg-slate-50/50 p-3 transition hover:border-violet-300 hover:bg-white"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.style}`}
                        >
                          {badge.label}
                        </span>
                        {subChips.map((chip) => (
                          <span
                            key={chip}
                            className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                          >
                            {chip}
                          </span>
                        ))}
                      </div>

                      <div
                        className="relative"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          aria-label="항목 메뉴"
                          onClick={() => {
                            setOpenMenuId(isMenuOpen ? null : item.id);
                            setMoveOpenId(null);
                          }}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                        >
                          <svg
                            viewBox="0 0 16 16"
                            fill="currentColor"
                            className="h-3.5 w-3.5"
                          >
                            <circle cx="8" cy="3" r="1.3" />
                            <circle cx="8" cy="8" r="1.3" />
                            <circle cx="8" cy="13" r="1.3" />
                          </svg>
                        </button>

                        {isMenuOpen && (
                          <div className="absolute right-0 top-7 z-30 w-36 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                            {isCanvasItem && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingItemId(item.id);
                                  setEditingItemTitle(item.title);
                                  setOpenMenuId(null);
                                  setMoveOpenId(null);
                                }}
                                className="w-full px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                제목 수정
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                setMoveOpenId(isMoveOpen ? null : item.id)
                              }
                              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <span>폴더 이동</span>
                              <span className="text-[10px] text-slate-400">
                                {isMoveOpen ? "▴" : "▾"}
                              </span>
                            </button>

                            {isMoveOpen && (
                              <div className="border-y border-slate-100 bg-slate-50/70 py-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleMoveItem(item.id, null)
                                  }
                                  className="flex w-full items-center justify-between px-4 py-1 text-left text-[11px] text-slate-600 hover:bg-slate-100"
                                >
                                  <span>미분류</span>
                                  {item.folderId === null && (
                                    <span className="text-violet-600">✓</span>
                                  )}
                                </button>
                                {folders.map((f) => (
                                  <button
                                    key={f.id}
                                    type="button"
                                    onClick={() =>
                                      void handleMoveItem(item.id, f.id)
                                    }
                                    className="flex w-full items-center justify-between px-4 py-1 text-left text-[11px] text-slate-600 hover:bg-slate-100"
                                  >
                                    <span className="truncate">{f.name}</span>
                                    {item.folderId === f.id && (
                                      <span className="text-violet-600">✓</span>
                                    )}
                                  </button>
                                ))}
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId(null);
                                setMoveOpenId(null);
                                setConfirmTarget({
                                  type: "item",
                                  item,
                                  displayTitle,
                                });
                              }}
                              className="w-full px-3 py-1.5 text-left text-xs font-medium text-red-600 hover:bg-red-50"
                            >
                              삭제
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {editingItemId === item.id ? (
                      <div
                        className="mt-1.5 flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={editingItemTitle}
                          autoFocus
                          onChange={(e) => setEditingItemTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void handleRenameItem(item.id);
                            } else if (e.key === "Escape") {
                              setEditingItemId(null);
                            }
                          }}
                          className="min-w-0 flex-1 rounded border border-violet-400 bg-white px-2 py-1 text-xs font-semibold text-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRenameItem(item.id)}
                          className="shrink-0 rounded bg-violet-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-violet-700"
                        >
                          저장
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingItemId(null)}
                          className="shrink-0 rounded px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-200"
                        >
                          취소
                        </button>
                      </div>
                    ) : (
                      <div className="mt-1.5 text-xs font-bold text-slate-900 line-clamp-1">
                        {displayTitle}
                      </div>
                    )}

                    <p className="mt-1 text-[11px] leading-relaxed text-slate-500 line-clamp-2">
                      {item.outputPayload}
                    </p>
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (isCanvasOnCanvasPage) {
                            onSelectItem(item);
                          } else {
                            router.push(badge.targetUrl);
                          }
                          onClose();
                        }}
                        className="text-[11px] font-semibold text-violet-700 hover:underline"
                      >
                        {badge.actionLabel}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>

      {confirmTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4 backdrop-blur-[1px]"
          onClick={(e) => {
            e.stopPropagation();
            if (!isDeleting) setConfirmTarget(null);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-100 text-sm font-bold text-red-600">
                !
              </span>
              <h3 className="text-base font-bold text-slate-900">
                {confirmTarget.type === "folder"
                  ? "폴더를 삭제할까요?"
                  : "히스토리를 삭제할까요?"}
              </h3>
            </div>

            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-600">
              {confirmTarget.type === "folder"
                ? `'${confirmTarget.folder.name}' 폴더를 삭제합니다.\n폴더 안의 히스토리는 '전체'에서 계속 확인할 수 있습니다.`
                : `'${confirmTarget.displayTitle}' 항목을 삭제합니다.\n삭제된 히스토리는 복구할 수 없습니다.`}
            </p>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                취소
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                {isDeleting ? "삭제 중..." : "삭제"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
