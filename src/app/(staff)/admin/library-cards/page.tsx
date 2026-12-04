import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Borrow Management",
};

import { BorrowingFormView } from "@/components/circulation/BorrowingFormView";

export default function AdminLibraryCardsPage() {
  return <BorrowingFormView />;
}
