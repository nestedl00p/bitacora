import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { MachineView } from "@/lib/qr/types";
import { requestTime } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { Reporter } from "./reporter";

export const metadata: Metadata = { title: "Reportar paro", robots: { index: false, follow: false } };

/** The page a machine's QR label opens: report it down or back up with a staff PIN. No login. */
export default async function ReporterPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const { data, error } = await createAdminClient().rpc("qr_machine", { p_token: token });
  if (error) throw error;
  if (!data) notFound();
  return <Reporter token={token} initial={data as unknown as MachineView} renderedAt={requestTime()} />;
}
