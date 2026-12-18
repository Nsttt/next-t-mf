import "server-only";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";

export async function reserve(previous, data) {
  const count = Number(data.get("quantity"));
  if (
    !Number.isInteger(count) ||
    count <= 0 ||
    count > Number(process.env.CATALOG_STOCK || 7)
  )
    return "Unavailable quantity";
  const jar = await cookies();
  jar.set("reserved", String(count), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
  revalidatePath("/products/[sku]", "page");
  return "Reserved " + count + " mugs";
}
