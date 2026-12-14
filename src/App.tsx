import { lazy, Suspense, useState } from "react";
import { Contact } from "./components/Contact";
import { Estimate } from "./components/Estimate";
import { Faq } from "./components/Faq";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { Hero } from "./components/Hero";
import { Material } from "./components/Material";
import { Process } from "./components/Process";
import { RealCases } from "./components/RealCases";
import { Value } from "./components/Value";
import { ServiceArea } from "./components/ServiceArea";
import { LeadModal } from "./components/LeadModal";
import { LeadNudges } from "./components/LeadNudges";
import { FloatingContacts } from "./components/FloatingContacts";
import { CookieBanner } from "./components/CookieBanner";
import { Metrica } from "./components/Metrica";
const LegalPage = lazy(() => import("./components/LegalPage").then(({ LegalPage }) => ({ default: LegalPage })));
const AdminPage = lazy(() => import("./components/AdminPage").then(({ AdminPage }) => ({ default: AdminPage })));

export function App() {
  const [leadOpen, setLeadOpen] = useState(false);
  const path = window.location.pathname.replace(/^\/|\/$/g, "");
  if (["privacy", "consent", "cookies", "analytics-consent", "requisites"].includes(path)) return <><Suspense fallback={null}><LegalPage type={path} /></Suspense><CookieBanner /><Metrica /></>;
  if (path === "admin") return <Suspense fallback={null}><AdminPage /></Suspense>;
  return (
    <>
      <Header onLead={() => setLeadOpen(true)} />
      <main>
        <Hero onLead={() => setLeadOpen(true)} />
        <Value />
        <RealCases />
        <ServiceArea />
        <Estimate onLead={() => setLeadOpen(true)} />
        <Material />
        <Process />
        <Faq />
        <Contact onLead={() => setLeadOpen(true)} />
      </main>
      <Footer />
      <FloatingContacts />
      <LeadModal open={leadOpen} onClose={() => setLeadOpen(false)} />
      <LeadNudges leadModalOpen={leadOpen} />
      <CookieBanner />
      <Metrica />
    </>
  );
}
