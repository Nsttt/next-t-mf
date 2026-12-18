"use client";
import { useActionState } from "react";
import { reserve } from "catalog/reserve";
export default function Reserve() {
  const [result, action, pending] = useActionState(reserve, "");
  return (
    <form action={action}>
      <label>
        Quantity <input type="number" defaultValue="2" name="quantity" />
      </label>
      <button disabled={pending}>Reserve</button>
      <p>{result}</p>
    </form>
  );
}
