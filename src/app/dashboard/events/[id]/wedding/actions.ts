"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { lagosLocalToIso } from "@/lib/format";
import { backTo, moneyField, requireManager, textField } from "@/lib/plan";
import { createAdminClient } from "@/lib/supabase/server";

const base = (eventId: string) => `/dashboard/events/${eventId}/wedding`;
const asoPath = (eventId: string) => `${base(eventId)}/aso-ebi`;
const UUID = /^[0-9a-f-]{36}$/;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

export async function savePage(eventId: string, form: FormData) {
  const { supabase } = await requireManager(eventId);
  const row = {
    event_id: eventId,
    couple_names: textField(form.get("coupleNames"), 100),
    tagline: textField(form.get("tagline"), 120),
    story: textField(form.get("story"), 4000),
    dress_code: textField(form.get("dressCode"), 300),
    transfer_details: textField(form.get("transferDetails"), 500),
    published: form.get("published") === "on",
    aso_ebi_enabled: form.get("asoEbiEnabled") === "on",
    gifts_enabled: form.get("giftsEnabled") === "on",
    updated_at: new Date().toISOString(),
  };
  if (row.published && !row.couple_names) backTo(base(eventId), "Add the couple's names before publishing the page.");
  const { error } = await supabase.from("wedding_pages").upsert(row, { onConflict: "event_id" });
  if (error) {
    console.error("savePage failed", error);
    backTo(base(eventId), "Could not save the page. Please try again.");
  }
  revalidatePath(base(eventId));
  redirect(`${base(eventId)}?saved=1`);
}

export async function addScheduleItem(eventId: string, form: FormData) {
  const { supabase } = await requireManager(eventId);
  const title = textField(form.get("title"), 100);
  const startsAt = lagosLocalToIso(String(form.get("startsAt") ?? ""));
  if (!title || !startsAt) backTo(base(eventId), "Give the item a name and a time, e.g. Church service at 10:00 am.");
  const { error } = await supabase.from("wedding_schedule").insert({ event_id: eventId, title, starts_at: startsAt, place: textField(form.get("place"), 100) });
  if (error) {
    backTo(base(eventId), error.message.includes("LIMIT_REACHED") ? "That's the most programme items a page can hold (25)." : "Could not add that. Please try again.");
  }
  revalidatePath(base(eventId));
  redirect(base(eventId));
}

export async function deleteScheduleItem(eventId: string, itemId: string) {
  const { supabase } = await requireManager(eventId);
  if (UUID.test(itemId)) await supabase.from("wedding_schedule").delete().eq("id", itemId).eq("event_id", eventId);
  revalidatePath(base(eventId));
}

// Photos are shrunk in the browser, then stored in the public wedding-photos bucket by the server
// (the bucket has no browser write access). The row insert goes through RLS, which also enforces the 12-photo cap.
export async function uploadPhoto(eventId: string, form: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const { supabase } = await requireManager(eventId);
  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a photo first." };
  if (!PHOTO_TYPES.includes(file.type)) return { ok: false, error: "Photos must be JPEG, PNG or WebP." };
  if (file.size > MAX_PHOTO_BYTES) return { ok: false, error: "That photo is too big (3 MB limit)." };

  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `${eventId}/${randomUUID()}.${ext}`;
  const admin = createAdminClient();
  const up = await admin.storage.from("wedding-photos").upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, cacheControl: "31536000" });
  if (up.error) {
    console.error("photo upload failed", up.error);
    return { ok: false, error: "Could not upload the photo. Please try again." };
  }
  const { error } = await supabase.from("wedding_photos").insert({ event_id: eventId, path, caption: textField(form.get("caption"), 120) });
  if (error) {
    await admin.storage.from("wedding-photos").remove([path]);
    return { ok: false, error: error.message.includes("LIMIT_REACHED") ? "A page can hold 12 photos. Remove one first." : "Could not save the photo. Please try again." };
  }
  revalidatePath(base(eventId));
  return { ok: true };
}

export async function deletePhoto(eventId: string, photoId: string) {
  const { supabase } = await requireManager(eventId);
  if (!UUID.test(photoId)) return;
  const { data: photo } = await supabase.from("wedding_photos").select("path").eq("id", photoId).eq("event_id", eventId).maybeSingle();
  if (!photo) return;
  await supabase.from("wedding_photos").delete().eq("id", photoId);
  await supabase.from("wedding_pages").update({ cover_path: null }).eq("event_id", eventId).eq("cover_path", photo.path);
  await createAdminClient().storage.from("wedding-photos").remove([photo.path]);
  revalidatePath(base(eventId));
}

export async function setCover(eventId: string, photoId: string) {
  const { supabase } = await requireManager(eventId);
  if (!UUID.test(photoId)) return;
  const { data: photo } = await supabase.from("wedding_photos").select("path").eq("id", photoId).eq("event_id", eventId).maybeSingle();
  if (!photo) return;
  const { data } = await supabase.from("wedding_pages").update({ cover_path: photo.path }).eq("event_id", eventId).select("event_id");
  if (!data?.length) backTo(base(eventId), "Save the page details first, then choose a cover photo.");
  revalidatePath(base(eventId));
}

// --- Aso-ebi ---------------------------------------------------------------------------------

export async function addOption(eventId: string, form: FormData) {
  const { supabase } = await requireManager(eventId);
  const name = textField(form.get("name"), 80);
  const price = moneyField(form.get("price"));
  const quantityRaw = String(form.get("quantity") ?? "").trim();
  const quantity = quantityRaw ? Number(quantityRaw) : null;
  if (!name) backTo(asoPath(eventId), "Name the option, e.g. Ladies lace + gele.");
  if (price === null || price === undefined || price < 10_000) backTo(asoPath(eventId), "Enter a price of at least ₦100, e.g. 15000.");
  if (quantity !== null && (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000)) {
    backTo(asoPath(eventId), "Stock must be a whole number, or leave it blank for unlimited.");
  }
  const { error } = await supabase
    .from("aso_ebi_options")
    .insert({ event_id: eventId, name, description: textField(form.get("description"), 500), price_kobo: price, quantity });
  if (error) {
    backTo(asoPath(eventId), error.message.includes("LIMIT_REACHED") ? "That's the most options a page can hold (15)." : "Could not add that option. Please try again.");
  }
  revalidatePath(asoPath(eventId));
  redirect(asoPath(eventId));
}

export async function setOptionActive(eventId: string, optionId: string, active: boolean) {
  const { supabase } = await requireManager(eventId);
  if (UUID.test(optionId)) await supabase.from("aso_ebi_options").update({ active }).eq("id", optionId).eq("event_id", eventId);
  revalidatePath(asoPath(eventId));
}

export async function deleteOption(eventId: string, optionId: string) {
  const { supabase } = await requireManager(eventId);
  if (UUID.test(optionId)) await supabase.from("aso_ebi_options").delete().eq("id", optionId).eq("event_id", eventId);
  revalidatePath(asoPath(eventId));
}

export async function setCollected(eventId: string, orderId: string, collected: boolean) {
  const { supabase } = await requireManager(eventId);
  if (UUID.test(orderId)) await supabase.rpc("set_order_collected", { p_order: orderId, p_collected: collected });
  revalidatePath(asoPath(eventId));
}
