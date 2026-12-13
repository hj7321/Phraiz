"use client";

import { useEffect, useState } from "react";

export type PlanTier = "FREE" | "PRO";
export type QuotaContext = "workspace" | "paraphrase" | "summary" | "citation";

interface QuotaStatus {
  memberId: string;
  tier: string;
  usedCredits: number;
  monthlyLimit: number;
  remainingCredits: number;
  premiumModelAllowed: boolean;
  pdfSummaryAllowed: boolean;
}

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";

const TIER_DESCRIPTIONS: Record<QuotaContext, Record<PlanTier, string>> = {
  workspace: {
    FREE: "경량 모델(Haiku) · PDF 요약 제한",
    PRO: "주력 모델(Sonnet) · PDF 요약 허용",
  },
  paraphrase: {
    FREE: "경량 모델(Haiku 5.5) · 1크레딧",
    PRO: "주력 모델(Sonnet 5.5) · 3크레딧",
  },
  summary: {
    FREE: "텍스트 요약 허용(2크레딧) · PDF 업로드 제한",
    PRO: "텍스트(2크레딧) · PDF 멀티모달 요약 허용(5크레딧)",
  },
  citation: {
    FREE: "Zotero·Crossref 검증 + 경량 폴백 · 1크레딧",
    PRO: "Zotero·Crossref 검증 + LLM 폴백 허용 · 1크레딧",
  },
};

export function QuotaStatusBar({
  tier,
  onChangeTier,
  refreshTrigger,
  context = "workspace",
}: {
  tier: PlanTier;
  onChangeTier: (t: PlanTier) => void;
  refreshTrigger: number;
  context?: QuotaContext;
}) {
  const [quota, setQuota] = useState<QuotaStatus | null>(null);

  useEffect(() => {
    let active = true;
    const loadQuota = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/v2/ai/quota`, {
          headers: { "X-Plan-Tier": tier },
        });
        if (res.ok && active) {
          setQuota((await res.json()) as QuotaStatus);
        }
      } catch {
        // ignore network error in status bar
      }
    };
    void loadQuota();
    return () => {
      active = false;
    };
  }, [tier, refreshTrigger]);

  const pct =
    quota && quota.monthlyLimit > 0
      ? Math.min(
          100,
          Math.round((quota.usedCredits / quota.monthlyLimit) * 100),
        )
      : 0;

  const barColor =
    pct >= 85 ? "bg-red-500" : pct >= 60 ? "bg-amber-500" : "bg-violet-600";

  const countColor =
    pct >= 85
      ? "text-red-600"
      : pct >= 60
        ? "text-amber-600"
        : "text-slate-900";

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-semibold text-slate-700">플랜 선택:</span>
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
          {(["FREE", "PRO"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onChangeTier(t)}
              className={`rounded px-2.5 py-1 font-semibold transition ${
                tier === t
                  ? t === "PRO"
                    ? "bg-violet-600 text-white"
                    : "bg-slate-800 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-slate-500">
            {TIER_DESCRIPTIONS[context][tier]}
          </span>

          {(context === "paraphrase" || context === "workspace") && (
            <div className="group relative inline-flex items-center">
              <button
                type="button"
                aria-label="모델 차이 안내"
                className="flex h-4 w-4 items-center justify-center rounded-full border border-slate-300 bg-white text-[11px] font-bold text-slate-500 transition hover:border-violet-500 hover:text-violet-600"
              >
                ?
              </button>
              <div className="pointer-events-none invisible absolute left-0 top-6 z-20 w-72 rounded-lg border border-slate-200 bg-slate-900 p-3 text-xs leading-relaxed text-slate-100 opacity-0 shadow-lg transition group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
                <div className="font-semibold text-white">
                  주력 vs 경량 모델 차이
                </div>
                <p className="mt-1.5 text-slate-300">
                  <strong className="text-blue-300">
                    PRO · 주력 (Sonnet 5.5):
                  </strong>{" "}
                  정교한 한국어 학술 문체와 3~5단계 고강도 구조 재구성에
                  최적화되어 있습니다.
                </p>
                <p className="mt-1.5 text-slate-300">
                  <strong className="text-emerald-300">
                    FREE · 경량 (Haiku 5.5):
                  </strong>{" "}
                  응답 속도가 훨씬 빠르고 API 원가가 약 20배 저렴해 1~2단계
                  맞춤법·유창성 교정에 적합합니다.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {quota && (
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-slate-600">
              오늘 무료 체험{" "}
              <strong className={countColor}>
                {quota.usedCredits} / {quota.monthlyLimit} 크레딧
              </strong>
            </span>
            <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-200">
              <div
                className={`h-full transition-all duration-300 ${barColor}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="text-[11px] text-slate-400">(자정 초기화)</span>
          </div>
        </div>
      )}
    </div>
  );
}
