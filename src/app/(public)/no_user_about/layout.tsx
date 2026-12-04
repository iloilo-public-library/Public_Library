import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "About Us",
  description:
    "Learn about the Iloilo City Public Library, Dr. Graciano Lopez Jaena Learning Resource Center and Museum, its sections, hours, branches, and guidelines.",
};

export default function RouteLayout({ children }: { children: ReactNode }) {
  return children;
}
