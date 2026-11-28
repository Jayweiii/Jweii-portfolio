import type { Metadata } from "next";
import { DiceTray } from "@/components/DiceTray";
import { PageHeader } from "@/components/PageHeader";
import { SectionHead } from "@/components/SectionHead";
import { profile } from "@/lib/profile";

const description = "Small things I built for fun. Pick one up.";

export const metadata: Metadata = {
  title: "Tools",
  description: "Small interactive tools by Jason Wei, starting with a dice tray you roll by shaking your phone.",
  alternates: { canonical: "/tools/" },
  openGraph: {
    title: "Tools · Jason Wei",
    description,
    url: "/tools/",
    images: [{ url: profile.portrait.src, alt: profile.portrait.alt }],
  },
};

export default function ToolsPage() {
  return (
    <>
      <PageHeader dwg="Dwg JW-004" kicker="Tooling" title="Tools" lead={description} />
      <section id="dice" aria-labelledby="dice-heading" className="scroll-mt-6 px-4 py-8 sm:px-8 sm:py-12">
        <SectionHead n="1" id="dice-heading" label="Shake to roll" title="Dice tray" />
        <div className="mt-6">
          <DiceTray />
        </div>
      </section>
    </>
  );
}
