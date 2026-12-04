"use server";

import { redirect } from "next/navigation";
import { cermaqEnabled, isCermaqCampaign } from "../../../lib/soluciones/uv-cermaq-config";
import { createCermaqSession, verifyCermaqAccessCode } from "../../../lib/soluciones/uv-cermaq-session";
import { resolvePublicSolutionTag } from "../../../lib/soluciones/public-record";

export async function openCermaqSession(token: string, form: FormData) {
  if (!cermaqEnabled() || !/^[A-Za-z0-9_-]{32,100}$/.test(token)) return;
  const code = form.get("code");
  if (typeof code !== "string" || !verifyCermaqAccessCode(code)) redirect("/s/" + token + "?access=denied");
  const record = await resolvePublicSolutionTag(token);
  if (record?.kind !== "campaignLanding" || !isCermaqCampaign(record)) return;
  const granted = await createCermaqSession(code);
  redirect("/s/" + token + (granted ? "" : "?access=denied"));
}
