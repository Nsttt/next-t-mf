import { inventory } from "catalog/Stock";
export async function GET(request, { params }) {
  const { sku } = await params;
  return Response.json(await inventory(sku));
}
