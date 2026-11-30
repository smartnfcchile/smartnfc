"use server";

import { redirect } from "next/navigation";
import { cermaqEnabled, isCermaqCampaign } from "../../../lib/soluciones/uv-cermaq-config";
import { createCermaqSession } from "../../../lib/soluciones/uv-cermaq-session";
import { resolvePublicSolutionTag } from "../../../lib/soluciones/public-record";

export async function openCermaqSession(token: string, form: FormData) {
  if (!cermaqEnabled() || !/^[A-Za-z0-9_-]{32,100}$/.test(token)) return;
  const record = await resolvePublicSolutionTag(token);
  if (record?.kind !== "campaignLanding" || !isCermaqCampaign(record)) return;
  const code = form.get("code");
  const granted = typeof code === "string" && await createCermaqSession(code);
  redirect("/s/" + token + (granted ? "" : "?access=denied"));
}
