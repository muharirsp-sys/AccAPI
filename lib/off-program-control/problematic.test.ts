/* Batas klaim memakai tanggal WITA: di hari batasnya sendiri belum lewat, lewat mulai pukul 00.00 WITA hari berikutnya. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { detectProblematicBatches, lewatBatasKlaim } from "./problematic.ts";

const jam = (wita: string) => Date.parse(`${wita}+08:00`);

test("batas klaim: hari itu sendiri belum lewat, esok harinya lewat; daftar lewat waktu memakai aturan yang sama", () => {
    const batch = { id: "b1", noPengajuan: "001/UJI/12/2026", principleName: "UJI", status: "Claim Approved", smStatus: "Approved by SM", claimStatus: "Approved",
        omStatus: "Waiting Approval", financeStatus: "Not Started", finalStatus: "Not Started", claimDeadline: "2026-12-24" };
    for (const [saat, lewat] of [["2026-12-24T07:30:00", false], ["2026-12-24T10:00:00", false], ["2026-12-24T23:59:00", false], ["2026-12-25T00:01:00", true]] as const) {
        const now = jam(saat);
        assert.equal(lewatBatasKlaim("2026-12-24", now), lewat, saat);
        assert.equal(detectProblematicBatches([batch] as never, { now }).some((p) => p.code === "DEADLINE_BERKAS_BELUM_LENGKAP"), lewat, `daftar ${saat}`);
    }
    assert.deepEqual([null, "", "bukan tanggal"].map((d) => lewatBatasKlaim(d, jam("2026-12-25T00:01:00"))), [false, false, false]);
});
