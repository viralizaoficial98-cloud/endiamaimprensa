import type { Partner } from "@/domain/entities";
import { buildGroupShowcase } from "@/lib/grupo-endiama";
import { Container } from "@/presentation/components/ui/container";
import { SectionHeader } from "@/presentation/components/ui/section-header";
import { GroupCarousel } from "./group-carousel";

export function PartnersSection({ partners }: { partners: Partner[] }) {
  const items = buildGroupShowcase(partners);

  return (
    <section
      aria-labelledby="grupo-endiama-titulo"
      className="border-y border-neutral-200/70 bg-[#fbfcfb] py-20 sm:py-24 dark:border-white/5 dark:bg-white/[0.02]"
    >
      <Container>
        <div id="grupo-endiama-titulo">
          <SectionHeader eyebrow="Grupo ENDIAMA" title="Empresas Subsidiárias e Participadas" />
        </div>
        <GroupCarousel items={items} label="Empresas Subsidiárias e Participadas do Grupo ENDIAMA" />
      </Container>
    </section>
  );
}
