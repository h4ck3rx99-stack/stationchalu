import type { Metadata } from "next";
import { OperationsScreen } from "../../components/OperationsScreen";

export const metadata: Metadata = { title: "Operations, StationChalu" };

export default function OperationsPage() {
  return <OperationsScreen />;
}
