import ServerEntry from "next-turbopack-federation/server-entry";
import Product from "./product";
export default function Catalog() {
  return (
    <main>
      <ServerEntry />
      <h1>Catalog</h1>
      <Product />
    </main>
  );
}
