import { useEffect, useState } from "react";

import { onArchiveNotice, type ArchiveNotice } from "@/components/bot-archive";
import { NoticeToast } from "@/components/NoticeCard";

/** Where the sidebar is not drawn, its corner notice (a todo noted or not) shows as the plain toast. */
export function SidebarlessNotice() {
  const [notice, setNotice] = useState<ArchiveNotice | null>(null);
  useEffect(() => onArchiveNotice(setNotice), []);
  return notice && <NoticeToast text={notice.text} onDone={() => setNotice(null)} />;
}
