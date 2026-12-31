import type { Metadata } from "next";
import { TechnicianScreen } from "../../components/TechnicianScreen";

export const metadata: Metadata = { title: "Job card, StationChalu" };

export default function TechnicianPage() {
  return <TechnicianScreen />;
}
