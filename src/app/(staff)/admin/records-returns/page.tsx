import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Borrow History & Returns",
};

import { BorrowHistoryView } from "@/components/circulation/BorrowHistoryView";

export default function AdminRecordsReturnsPage() {
  return <BorrowHistoryView />;
}
