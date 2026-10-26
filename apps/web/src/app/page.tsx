import { redirect } from "next/navigation";
import { MAINTENANCE_ONLY } from "@/lib/modules";

export default function Home() {
  redirect(MAINTENANCE_ONLY ? "/mantenimiento" : "/flota");
}
