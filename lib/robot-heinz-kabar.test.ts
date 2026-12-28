/*
 * Tujuan: Permintaan ke robot Heinz bisa berjalan bermenit-menit dan menulis ke Dome atau Accurate. Jawaban yang putus atau 504 harus tampil
 *   "belum pasti", bukan "gagal", supaya tidak langsung ditekan ulang; dan aksi yang menulis faktur ke Accurate wajib lewat dialog.
 * Caller: npm test. Dependensi: app/(dashboard)/principal-order (bersama, robot-heinz/kabar), sumber layar robot-heinz. Side Effects: fetch dipalsukan.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { tulis } from "../app/(dashboard)/principal-order/bersama.ts";
import { kabarGagal } from "../app/(dashboard)/principal-order/robot-heinz/kabar.ts";

const asli = globalThis.fetch;
const kabar = async (jawab: () => Promise<Response>) => {
    globalThis.fetch = jawab as typeof fetch;
    try { await tulis("/api/x", { body: { aksi: "jalankan" }, gagal: "Robot belum bisa dijalankan" }); return null; } catch (e) { return kabarGagal(e); } finally { globalThis.fetch = asli; }
};

test("putus, 504, dan jawaban bukan JSON = belum pasti; penolakan server = belum berhasil dengan alasannya", async () => {
    for (const jawab of [async () => { throw new TypeError("Failed to fetch"); }, async () => new Response("<html>504</html>", { status: 504 }), async () => new Response("<html>ok</html>", { status: 200 })]) {
        const k = await kabar(jawab);
        assert.equal(k?.tone, "warn");
        assert.match(`${k?.judul} ${k?.teks}`, /belum pasti.*riwayat/i);
        assert.doesNotMatch(`${k?.judul} ${k?.teks}`, /gagal|HTTP|fetch/i);
    }
    assert.deepEqual(await kabar(async () => Response.json({ ok: false, error: "Robot sedang bekerja" }, { status: 409 })), { tone: "neg", judul: "Belum berhasil.", teks: "Robot sedang bekerja" });
    assert.equal(await kabar(async () => Response.json({ ok: true })), null);
});

test("layar robot memakai satu pintu kirim itu, dan dua tombol yang menulis faktur membuka dialog", () => {
    for (const f of ["FakturHeinz", "ProsesDome", "RobotHeinz", "SoDitahan"]) {
        const isi = readFileSync(`app/(dashboard)/principal-order/robot-heinz/${f}.tsx`, "utf8");
        assert.doesNotMatch(isi, /method: "POST"/, `${f} mengirim lewat fetch sendiri`);
    }
    const faktur = readFileSync("app/(dashboard)/principal-order/robot-heinz/FakturHeinz.tsx", "utf8");
    assert.match(faktur, /tombol\("uji", "Kirim 1 faktur \(uji\)", \(\) => setDialog\("uji"\)/);
    assert.match(faktur, /tombol\("aktif", "Aktifkan kirim otomatis", \(\) => setDialog\("aktif"\)/);
    assert.equal(faktur.match(/<ConfirmDialog/g)?.length, 2);
});
