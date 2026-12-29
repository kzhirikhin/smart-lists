"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import toast from "react-hot-toast";

import { exportCloudData } from "@/app/actions/export";

/** Скачивание без сервера: ссылка на Blob, которую отзываем после клика. */
function download(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Пункт меню настроек: файл со всеми своими данными для нового приложения. */
export default function CloudExportButton() {
  const t = useTranslations("CloudExport");
  const [busy, setBusy] = useState(false);

  async function handleClick() {
    setBusy(true);
    try {
      const result = await exportCloudData();
      if (result.success) {
        download(result.text, `smart-lists-cloud-${new Date().toISOString().slice(0, 10)}.json`);
        toast.success(t("done"));
      } else if (result.error === "doesNotFit") {
        toast.error(t("doesNotFit", { name: result.where ?? "" }), { duration: 10_000 });
      } else {
        toast.error(t(result.error === "dailyLimitReached" ? "dailyLimit" : "failed"));
      }
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        data-testid="cloud-export"
        disabled={busy}
        onClick={handleClick}
        className="flex w-full cursor-pointer items-center gap-3 text-left text-sm text-gray-600 transition hover:text-gray-900 disabled:cursor-default disabled:opacity-50 dark:text-zinc-300 dark:hover:text-zinc-100"
      >
        <Download size={16} aria-hidden className="shrink-0" />
        {t("button")}
      </button>
      <p className="mt-1.5 text-xs text-gray-400 dark:text-zinc-500">{t("hint")}</p>
    </div>
  );
}
