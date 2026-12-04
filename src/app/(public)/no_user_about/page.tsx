"use client";

import { useState } from "react";
import { PublicTopbar } from "@/components/landing/PublicTopbar";
import { AboutUsContent } from "@/components/landing/AboutUsContent";
import { PublicFooter } from "@/components/landing/PublicFooter";
import { MembershipModal } from "@/components/landing/MembershipModal";
import { LegalModal, type LegalModalType } from "@/components/landing/LegalModal";

export default function AboutUsPage() {
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [legalModal, setLegalModal] = useState<LegalModalType>(null);

  return (
    <div className="min-h-screen">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[2000] focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-xl focus:bg-accent focus:px-4 focus:text-sm focus:font-semibold focus:text-on-accent focus:shadow-lg"
      >
        Skip to main content
      </a>
      <PublicTopbar
        onOpenMemberModal={() => setMemberModalOpen(true)}
        activePath="/no_user_about"
      />

      <main id="main-content" tabIndex={-1} className="pt-[88px]">
        <AboutUsContent />
      </main>

      <PublicFooter onOpenLegal={setLegalModal} />
      <MembershipModal open={memberModalOpen} onOpenChange={setMemberModalOpen} />
      <LegalModal type={legalModal} onClose={() => setLegalModal(null)} />
    </div>
  );
}
