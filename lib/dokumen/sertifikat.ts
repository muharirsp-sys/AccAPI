/*
 * Tujuan: Membaca tanda tangan elektronik bersertifikat di dalam PDF (owner Q801): siapa, penerbit sertifikatnya, dan apakah isinya masih sama seperti saat ditandatangani. Tanda tangannya dibuat di layanan penyelenggara, di sini hanya diperiksa.
 *   Nama dan penerbitnya dibaca dari sertifikat itu sendiri, jadi siapa pun bisa menuliskannya. Yang TIDAK diperiksa: apakah sertifikatnya benar keluaran penerbit itu, terdaftar di Komdigi, atau pernah dicabut. Layar menyebutkannya.
 * Caller: ./berkas (saat disimpan). Uji: ./sertifikat.test.ts. Dependensi: node:crypto. Main Functions: bacaTanda. Side Effects: tidak ada. Berkas yang tidak terbaca menghasilkan null, tidak pernah menggagalkan penyimpanan.
 */
import { X509Certificate, constants, createHash, verify } from "node:crypto";

export type SatuTanda = { nama: string; penerbit: string; /** Masa sertifikatnya, yyyy-mm-dd. */ dari: string; sampai: string; /** Waktu menurut penanda tangan, ISO; null = tidak ditulis. */ pada: string | null; /** Isi yang ditandatangani masih sama dan tanda tangannya cocok dengan sertifikatnya. */ utuh: boolean; /** Mencakup sampai akhir berkas. false = ada bagian yang ditambahkan sesudahnya, misalnya tanda tangan berikutnya. */ akhir: boolean };
export type TandaPdf = { rows: SatuTanda[] };

type Simpul = { tag: number; isi: Buffer; /** Termasuk kepala. */ penuh: Buffer };
/** Satu simpul DER di posisi `i`. */
function simpul(b: Buffer, i: number): Simpul {
    // Tanpa ini, satu bita sisa di ujung isinya membuat panjangnya bukan angka dan `anak` berputar sampai memorinya habis.
    if (i + 2 > b.length) throw new Error("DER");
    let n = b[i + 1], k = i + 2;
    if (n & 0x80) { const p = n & 0x7f; if (p === 0 || p > 4) throw new Error("DER"); n = b.readUIntBE(k, p); k += p; }
    if (k + n > b.length) throw new Error("DER");
    return { tag: b[i], isi: b.subarray(k, k + n), penuh: b.subarray(i, k + n) };
}
function anak(b: Buffer): Simpul[] { const x: Simpul[] = []; for (let i = 0; i < b.length;) { const s = simpul(b, i); x.push(s); i += s.penuh.length; } return x; }
const HASH: Record<string, string> = { "608648016503040201": "sha256", "608648016503040202": "sha384", "608648016503040203": "sha512" };
const OID = { data: "2a864886f70d010702", sidik: "2a864886f70d010904", waktu: "2a864886f70d010905", pss: "2a864886f70d01010a" };
const oid = (s: Simpul) => s.isi.toString("hex");
const sebut = (dn: string, ...k: string[]) => { for (const x of k) { const r = dn.split("\n").find((l) => l.startsWith(`${x}=`)); if (r) return r.slice(x.length + 1).trim().slice(0, 160); } return ""; };
const hariIso = (t: string) => new Date(t).toISOString().slice(0, 10);
/** "D:20261228101500+08'00'" dari PDF, atau "261228021500Z" dari tanda tangannya. */
function waktuPdf(t: string): string | null {
    const m = /^(\d{14})(?:([+-])(\d\d)'?(\d\d)|Z)?/.exec(t);
    if (!m) return null;
    const [, a, tanda, jam, menit] = m, d = new Date(`${a.slice(0, 4)}-${a.slice(4, 6)}-${a.slice(6, 8)}T${a.slice(8, 10)}:${a.slice(10, 12)}:${a.slice(12, 14)}${tanda ? `${tanda}${jam}:${menit}` : "Z"}`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function satu(isi: Buffer, der: Buffer, menurutPdf: string | null): Omit<SatuTanda, "akhir"> | null {
    const [jenis, luar] = anak(simpul(der, 0).isi);
    if (!luar || oid(jenis) !== OID.data) return null;
    const data = anak(simpul(luar.isi, 0).isi), sert = data.find((s) => s.tag === 0xa0), penanda = data.at(-1);
    if (!sert || penanda?.tag !== 0x31) return null;
    // Paling banyak 10 sertifikat: rantai asli tidak sampai lima, dan tiap percobaan bisa menghitung ulang seluruh berkas.
    const cert = anak(sert.isi).filter((s) => s.tag === 0x30).slice(0, 10).map((s) => new X509Certificate(s.penuh)), p = anak(anak(penanda.isi)[0].isi), atribut = p.find((s) => s.tag === 0xa0), alg = p.filter((s) => s.tag === 0x30), hash = HASH[oid(anak(alg[1].isi)[0])], cara = oid(anak(alg.at(-1)!.isi)[0]), ttd = p.find((s) => s.tag === 0x04);
    if (!cert.length || !ttd) return null;
    const a = atribut ? anak(atribut.isi).map((s) => anak(s.isi)) : [], nilai = (k: string) => { const x = a.find((s) => oid(s[0]) === k); return x ? anak(x[1].isi)[0] : null; };
    // Yang ditandatangani adalah daftar atributnya, dengan tanda SET sebagai kepala; atributnya memuat sidik isi PDF.
    const bahan = atribut ? Buffer.concat([Buffer.from([0x31]), atribut.penuh.subarray(1)]) : isi, sidik = nilai(OID.sidik), samaIsi = Boolean(hash) && (!atribut || (sidik !== null && createHash(hash).update(isi).digest().equals(sidik.isi)));
    const cocok = (c: X509Certificate) => { try { return Boolean(hash) && verify(hash, bahan, cara === OID.pss ? { key: c.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_AUTO } : c.publicKey, ttd.isi); } catch { return false; } };
    const punya = cert.find(cocok), c = punya ?? cert.find((x) => !x.ca) ?? cert[0], w = nilai(OID.waktu)?.isi.toString("latin1") ?? "";
    return { nama: sebut(c.subject, "CN", "O") || "Tanpa nama", penerbit: sebut(c.issuer, "O", "CN") || "Tidak disebut", dari: hariIso(c.validFrom), sampai: hariIso(c.validTo), pada: (w ? waktuPdf(w.length === 13 ? `20${w}` : w) : null) ?? menurutPdf, utuh: Boolean(punya) && samaIsi };
}
/** null = bukan PDF, tanpa tanda tangan, atau tanda tangannya tidak terbaca sama sekali. */
export function bacaTanda(b: Buffer): TandaPdf | null {
    if (b.subarray(0, 5).toString("latin1") !== "%PDF-") return null;
    const t = b.toString("latin1"), rows: SatuTanda[] = [];
    for (const m of [...t.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)].slice(0, 20)) {
        const [a, n, c, d] = m.slice(1).map(Number);
        // Harus dari awal berkas, dan celahnya persis satu isian heksadesimal: selain itu ada bagian yang tidak ikut ditandatangani.
        if (a !== 0 || c <= n || c + d > b.length || !/^<[0-9a-fA-F\s]+>$/.test(t.slice(n, c))) continue;
        try {
            const awal = t.lastIndexOf(" obj", m.index), akhir = t.indexOf("endobj", m.index), kepala = t.slice(Math.max(awal, 0), Math.min(n, m.index)) + t.slice(m.index, Math.max(n, m.index)) + t.slice(c, Math.max(akhir, c)).slice(0, 4000);
            const s = satu(Buffer.concat([b.subarray(0, n), b.subarray(c, c + d)]), Buffer.from(t.slice(n + 1, c - 1).replace(/\s+/g, ""), "hex"), waktuPdf(/\/M\s*\(D:([^)]{1,40})\)/.exec(kepala)?.[1] ?? ""));
            if (s) rows.push({ ...s, akhir: b.length - c - d <= 2 });
        } catch { /* tanda tangan yang bentuknya lain dilewati */ }
    }
    return rows.length ? { rows } : null;
}
