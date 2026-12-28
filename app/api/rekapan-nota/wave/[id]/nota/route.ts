/*
 * Tujuan: Isi wave — tambah nota dari pool, ubah prioritas, dan take-out berapproval gudang.
 *         Eksklusivitas dijamin unique index `uq_nota_aktif`, bukan validasi aplikasi:
 *         SELECT-lalu-INSERT punya jendela balapan, unique index tidak.
 * Caller: UI /rekapan-nota/wave/[id].
 * Dependensi: resolveRequestPermissions (otorisasi majemuk: manage vs approve_takeout), lib/db.
 * Main Functions: POST (tambah nota), PATCH (prioritas | takeout).
 * Side Effects: INSERT/UPDATE wave_assignment + wave_event.
 * BL-25: tiap tulis membaca status wave FOR SHARE di transaksinya sendiri -- take-out/prioritas ditolak (409) pada
 *   wave yang sudah dikonfirmasi/dibatalkan, termasuk bila itu terjadi di layar lain saat halaman ini masih terbuka.
 */
import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { ISI_SQL, ambilSetting, masterOutletSql } from "@/lib/rekapan-nota/query";
import { tolakUbahIsi, type UbahIsi, type WaveStatus } from "@/lib/rekapan-nota/wave-state";
import type { PoolClient } from "pg";

export const runtime = "nodejs";

type WaveRow = { id: number; tanggal: string; tipe: string; status: string };

async function ambilWave(id: number): Promise<WaveRow | null> {
    const r = await pool.query<WaveRow>(
        `SELECT id::int, tanggal::text, tipe::text, status::text FROM wave WHERE id = $1`, [id]);
    return r.rows[0] ?? null;
}

/** Di dalam transaksi: kunci baris wave FOR SHARE (transisi serentak menunggu) lalu periksa ulang statusnya. */
async function tolakBila(client: PoolClient, id: number, aksi: UbahIsi): Promise<string | null> {
    const r = await client.query<{ status: WaveStatus }>(`SELECT status::text FROM wave WHERE id = $1 FOR SHARE`, [id]);
    return r.rows[0] ? tolakUbahIsi(r.rows[0].status, aksi) : "Wave tidak ditemukan";
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!gate.perms!.has("rekapan_nota.manage"))
        return NextResponse.json({ error: "Akun Anda tidak punya izin untuk tindakan ini." }, { status: 403 });

    const id = Number((await ctx.params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "Wave tidak dikenali. Buka lagi dari Rekapan Nota." }, { status: 400 });
    const body = await req.json().catch(() => ({})) as { noNota?: string[]; prioritas?: string };
    const noNota = (body.noNota ?? []).map((s) => String(s).trim()).filter(Boolean);
    if (!noNota.length) return NextResponse.json({ error: "Pilih nota dulu." }, { status: 400 });

    const wave = await ambilWave(id);
    if (!wave) return NextResponse.json({ error: "Wave tidak ditemukan" }, { status: 404 });
    if (wave.status !== "draft")
        return NextResponse.json({ error: tolakUbahIsi(wave.status as WaveStatus, "tambah") }, { status: 409 });

    const prioritas = body.prioritas === "urgent" ? "urgent" : "normal";
    const kanvas = wave.tipe === "kanvas";
    const ambangRaw = await ambilSetting("rekapan.ambang_pareto_karton", "50");

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const tolak = await tolakBila(client, id, "tambah");
        if (tolak) {
            await client.query("ROLLBACK");
            return NextResponse.json({ error: tolak }, { status: 409 });
        }
        // Kunci bersama dengan unggah tanggal yang sama (unggah memegang versi eksklusifnya): snapshot karton/pareto
        // di bawah dibaca SESUDAH unggah yang sedang mengganti isi nota selesai, bukan dari isi lama (M1, BL-54).
        await client.query(`SELECT pg_advisory_xact_lock_shared(hashtext('rekapan_nota.upload'), ($1::date - DATE '2000-01-01'))`, [wave.tanggal]);
        // Snapshot klasifikasi dihitung SEKARANG dan disimpan: master boleh berubah besok,
        // rekapan hari ini tidak boleh ikut berubah (R2.2).
        const ins = await client.query<{ no_nota: string }>(
            `WITH mo AS (${masterOutletSql(`k.kunci IN (SELECT upper(kode_cust) FROM wave_line_pool
                                                     WHERE tanggal = $2::date AND no_nota = ANY($3::text[]))`)}),
             src AS (
                SELECT p.no_nota,
                       max(upper(c.area))                  AS area,
                       coalesce(max(c.grup_all), 'Gabung') AS grup_all,
                       coalesce(max(c.grup_gdi), 'Gabung') AS grup_gdi,
                       sum(p.qty_pcs / NULLIF(${ISI_SQL}, 0)) AS total_krt
                  FROM wave_line_pool p
                  LEFT JOIN mo c       ON c.kunci = upper(p.kode_cust)
                  LEFT JOIN item i     ON i.no = p.kode_barang
                 WHERE p.tanggal = $2::date AND p.no_nota = ANY($3::text[])
                 GROUP BY p.no_nota)
             INSERT INTO wave_assignment (wave_id, wave_tipe, no_nota, tanggal_wave, prioritas,
                 snap_grup_all, snap_grup_gdi, snap_area, snap_pareto, snap_total_krt, snap_kanvas, created_by)
             SELECT $1, $6::wave_tipe, src.no_nota, $2::date, $5::wave_prioritas,
                    src.grup_all, src.grup_gdi, src.area,
                    (src.total_krt >= $4), src.total_krt, $7::boolean, $8
               FROM src
              WHERE EXISTS (SELECT 1 FROM nota_kanvas k WHERE k.no_nota = src.no_nota) = $7
             ON CONFLICT DO NOTHING
             RETURNING no_nota`,
            [id, wave.tanggal, noNota, Number(ambangRaw) || 50, prioritas,
                wave.tipe, kanvas, gate.session!.user.id]);

        const masuk = ins.rows.map((r) => r.no_nota);
        const ditolak = noNota.filter((n) => !masuk.includes(n));

        // "Kenapa nota ini tidak ada di rekapan sore?" — dijawab dalam satu query, sesuatu
        // yang hari ini mustahil. Karena itu penolakan ikut dicatat, bukan cuma dibalas 409.
        let pemilik: unknown[] = [];
        if (ditolak.length) {
            const own = await client.query(
                `SELECT wa.no_nota, wa.wave_id::int, w.tanggal::text, w.nama
                   FROM wave_assignment wa JOIN wave w ON w.id = wa.wave_id
                  WHERE wa.dilepas = false AND wa.no_nota = ANY($1::text[])`, [ditolak]);
            pemilik = own.rows;
            await client.query(
                `INSERT INTO wave_event (wave_id, event, aktor_id, payload) VALUES ($1,'wave.nota_add_rejected',$2,$3::jsonb)`,
                [id, gate.session!.user.id, JSON.stringify({ no_nota: ditolak, pemilik })]);
        }
        if (masuk.length) {
            await client.query(
                `INSERT INTO wave_event (wave_id, event, aktor_id, payload) VALUES ($1,'wave.nota_added',$2,$3::jsonb)`,
                [id, gate.session!.user.id, JSON.stringify({ no_nota: masuk, prioritas })]);
        }
        await client.query("COMMIT");

        return NextResponse.json({ masuk, ditolak, pemilik }, { status: ditolak.length ? 409 : 200 });
    } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        return NextResponse.json({ error: "Gagal menambah nota", detail: String(e) }, { status: 500 });
    } finally {
        client.release();
    }
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;

    const id = Number((await ctx.params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "Wave tidak dikenali. Buka lagi dari Rekapan Nota." }, { status: 400 });
    const body = await req.json().catch(() => ({})) as
        { aksi?: string; noNota?: string; prioritas?: string; alasan?: string };
    const noNota = String(body.noNota ?? "").trim();
    if (!noNota) return NextResponse.json({ error: "Pilih nota dulu." }, { status: 400 });

    if (body.aksi === "prioritas") {
        if (!gate.perms!.has("rekapan_nota.manage"))
            return NextResponse.json({ error: "Akun Anda tidak punya izin untuk tindakan ini." }, { status: 403 });
        const prioritas = body.prioritas === "urgent" ? "urgent" : "normal";
        // Prioritas memengaruhi URUTAN, bukan keanggotaan (R4.2): ia tidak boleh membuat
        // nota hilang dari lembar mana pun — yang persis terjadi di workbook hari ini.
        return dalamTransaksi(id, "prioritas", "Gagal mengubah prioritas", async (client) => {
            const r = await client.query(
                `UPDATE wave_assignment SET prioritas = $3::wave_prioritas
                  WHERE wave_id = $1 AND no_nota = $2 AND dilepas = false`, [id, noNota, prioritas]);
            if (!r.rowCount) return NextResponse.json({ error: "Nota tidak ada di wave ini." }, { status: 404 });
            await client.query(
                `INSERT INTO wave_event (wave_id, event, aktor_id, payload) VALUES ($1,'wave.prioritas_changed',$2,$3::jsonb)`,
                [id, gate.session!.user.id, JSON.stringify({ no_nota: noNota, ke: prioritas })]);
            return NextResponse.json({ ok: true, prioritas });
        });
    }

    if (body.aksi === "takeout") {
        // Q9: melepas nota butuh persetujuan gudang, dengan alasan wajib. Yang memaksa
        // alasan terisi adalah ck_takeout di DB, bukan kesopanan di sini.
        if (!gate.perms!.has("rekapan_nota.approve_takeout"))
            return NextResponse.json({ error: "Akun Anda tidak punya izin Setujui lepas nota." }, { status: 403 });
        const alasan = String(body.alasan ?? "").trim();
        if (alasan.length < 5) return NextResponse.json({ error: "Isi alasan minimal 5 karakter." }, { status: 400 });

        return dalamTransaksi(id, "takeout", "Gagal melepas nota", async (client) => {
            const r = await client.query(
                `UPDATE wave_assignment
                    SET dilepas = true, dilepas_alasan = $3, dilepas_at = now(), dilepas_by = $4
                  WHERE wave_id = $1 AND no_nota = $2 AND dilepas = false`,
                [id, noNota, alasan, gate.session!.user.id]);
            if (!r.rowCount) return NextResponse.json({ error: "Nota tidak ada di wave ini atau sudah dilepas." }, { status: 404 });
            await client.query(
                `INSERT INTO wave_event (wave_id, event, aktor_id, payload) VALUES ($1,'wave.nota_released',$2,$3::jsonb)`,
                [id, gate.session!.user.id, JSON.stringify({ no_nota: noNota, alasan })]);
            return NextResponse.json({ ok: true, pesan: "Nota kembali ke daftar tunggu." });
        });
    }

    return NextResponse.json({ error: "Tindakan tidak dikenal. Muat ulang halaman." }, { status: 400 });
}

/** Satu transaksi: penjaga status wave (409) lalu tulis; jawaban non-2xx dari `kerja` membatalkan transaksi. */
async function dalamTransaksi(id: number, aksi: UbahIsi, gagal: string, kerja: (c: PoolClient) => Promise<NextResponse>) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const tolak = await tolakBila(client, id, aksi);
        if (tolak) {
            await client.query("ROLLBACK");
            return NextResponse.json({ error: tolak }, { status: tolak === "Wave tidak ditemukan" ? 404 : 409 });
        }
        const res = await kerja(client);
        await client.query(res.ok ? "COMMIT" : "ROLLBACK");
        return res;
    } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        return NextResponse.json({ error: gagal, detail: String(e) }, { status: 500 });
    } finally {
        client.release();
    }
}
