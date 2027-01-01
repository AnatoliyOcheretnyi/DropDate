import { SiteHeader } from "../../src/widgets/SiteHeader";

export { noindexMetadata as metadata } from "../../src/shared/lib/noindexMetadata";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      {children}
    </>
  );
}
