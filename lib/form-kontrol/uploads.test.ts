/* Tujuan: Jam di cap foto selalu WITA, apa pun zona jam servernya (owner 26 Des 2026). Caller: npm test. Side Effects: tidak ada. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { labelWaktu } from "./uploads";

test("labelWaktu: 23.30 UTC = 07.30 WITA esok harinya", () => assert.match(labelWaktu(new Date("2026-12-25T23:30:00Z")), /26.*07[.:]30/));
