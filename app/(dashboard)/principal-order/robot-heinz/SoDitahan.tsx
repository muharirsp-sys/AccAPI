"use client";
/*
 * Tujuan: Bagian "SO ditahan" layar Robot Heinz (owner 3 Des 2026): SO bermasalah kredit (layar Cek kredit Dome) atau ada barang
 *   kurang/kosong (layar Approve) ditahan robot. Per sales: tombol Kirim WA (pesan capture siap kirim, No HP diisi di sini), lalu
 *   sesudah sales membalas, admin menekan Lanjutkan / Batalkan per SO — robot mengerjakannya di putaran berikutnya.
 * Caller: RobotHeinz.tsx (data `ditahan` dari /api/principal-order/dome/robot).
 * Dependensi: /api/principal-order/dome/robot, components/fiori.
 * Main Functions: SoDitahan. Side Effects: POST tahan-putus / sales-hp (izin order.robot_dome); keputusan dikerjakan robot di Dome.
 */
import { useState } from "react";
import { MessageCircle } from "lucide-react";
import { Button, EmptyState, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";

type Kurang = { sku: string; asli: number; pesan: number; dapat: number; nama?: string };
type Putusan = { aksi: "lanjut" | "batal"; oleh: string; waktu: string };
type Tahan = { soId: string; so: string; jenis: "kredit" | "stok"; toko: string; sales: string; nilai: number; rincian: string[]; kurang?: Kurang[]; sejak?: string; putusan: Putusan | null };
export type KelompokDitahan = { sales: string; hp: string | null; wa: string | null; daftar: Tahan[] };

const API = "/api/principal-order/dome/robot";
const jam = (iso?: string) => iso ? `${new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" })} WITA` : "-";
const rupiah = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;

async function kirim(body: Record<string, unknown>): Promise<void> {
    let r: Response;
    try {
        r = await fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    } catch {
        throw new Error("Server tidak dapat dihubungi");
    }
    const j = await r.json().catch(() => ({}));
    if (!(r.ok && j.ok)) throw new Error(j.error || `HTTP ${r.status}`);
}

/** Rincian satu SO: baris kredit, atau barang kurang dengan nama (SKU bila nama tidak dikenal). */
function rincian(t: Tahan) {
    if (t.jenis === "kredit") return t.rincian.join(" · ");
    const kurang = (t.kurang ?? []).map((k) => `${k.nama ?? `SKU ${k.sku}`}: pesan ${k.pesan}, ${k.dapat ? `ada ${k.dapat}` : "kosong"}`);
    return [...kurang, ...t.rincian].join(" · ");
}

export default function SoDitahan({ kelompok, dibaca, bolehRobot, onBerubah }: { kelompok: KelompokDitahan[]; dibaca: string; bolehRobot: boolean; onBerubah: () => void }) {
    const [dialog, setDialog] = useState<{ t: Tahan; aksi: "lanjut" | "batal" } | null>(null);
    const [ubahHp, setUbahHp] = useState<{ sales: string; hp: string } | null>(null);
    const [galat, setGalat] = useState<string | null>(null);
    const [sibuk, setSibuk] = useState<string | null>(null);
    const jumlah = kelompok.reduce((n, k) => n + k.daftar.length, 0);

    const aksi = async (nama: string, body: Record<string, unknown>, sesudah?: () => void) => {
        setSibuk(nama); setGalat(null);
        try { await kirim(body); sesudah?.(); } catch (e) { setGalat(e instanceof Error ? e.message : String(e)); }
        setSibuk(null);
        onBerubah();
    };
    const status = (t: Tahan) => t.putusan
        ? <StatusBadge tone={t.putusan.aksi === "lanjut" ? "pos" : "neg"}>{t.putusan.aksi === "lanjut" ? "Lanjutkan" : "Batalkan"}: menunggu robot</StatusBadge>
        : <StatusBadge tone="warn">Menunggu jawaban sales</StatusBadge>;
    const tombol = (t: Tahan) => !bolehRobot ? null : t.putusan
        ? <Button variant="tertiary" busy={sibuk === `urung-${t.jenis}-${t.soId}`} onClick={() => void aksi(`urung-${t.jenis}-${t.soId}`, { aksi: "tahan-putus", soId: t.soId, jenis: t.jenis, putusan: "urung" })}>Urungkan</Button>
        : <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <Button variant="primary" onClick={() => setDialog({ t, aksi: "lanjut" })}>Lanjutkan</Button>
            <Button onClick={() => setDialog({ t, aksi: "batal" })}>Batalkan</Button>
        </div>;

    return (
        <Section title="SO ditahan" subtitle={`menunggu jawaban sales${dibaca ? ` · dibaca ${jam(dibaca)}` : ""}`}
            actions={jumlah ? <StatusBadge tone="warn">{jumlah} SO</StatusBadge> : undefined}>
            <div className="fi-sect-in" style={{ display: "grid", gap: "var(--stack)" }}>
                {galat && <MessageStrip tone="neg" title="Belum berhasil." onClose={() => setGalat(null)}>{galat}</MessageStrip>}
                <p className="fi-small fi-subtle">
                    SO dengan masalah kredit atau barang kurang/kosong tidak diproses robot sampai ada keputusan. Kirim capture ke sales lewat WA,
                    lalu sesudah sales membalas tekan Lanjutkan atau Batalkan; robot mengerjakannya di putaran berikutnya (paling lama 10 menit saat aktif).
                </p>
                {!jumlah && <EmptyState title="Tidak ada SO ditahan" message="SO tanpa masalah kredit dan stok diproses langsung oleh robot." />}
                {kelompok.map((k) => (
                    <div key={k.sales} style={{ display: "grid", gap: 8 }}>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                            <strong>{k.sales || "Tanpa nama sales"}</strong>
                            <span className="fi-small fi-subtle">{k.daftar.length} SO</span>
                            <span className="fi-spacer" />
                            {bolehRobot && (k.wa
                                ? <a className="fi-btn fi-btn--primary" href={k.wa} target="_blank" rel="noopener noreferrer"><MessageCircle className="fi-icon" aria-hidden /> Kirim WA ke {k.hp}</a>
                                : <span className="fi-small fi-subtle">{k.hp ? "Semua SO sudah diputus" : "No HP belum diisi"}</span>)}
                            {bolehRobot && <Button variant="tertiary" onClick={() => setUbahHp({ sales: k.sales, hp: k.hp ?? "" })}>{k.hp ? "Ubah No HP" : "Isi No HP"}</Button>}
                        </div>
                        {ubahHp?.sales === k.sales && (
                            <form onSubmit={(e) => { e.preventDefault(); void aksi("hp", { aksi: "sales-hp", sales: k.sales, hp: ubahHp.hp }, () => setUbahHp(null)); }}
                                style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
                                <FormField label={`No HP ${k.sales}`} help="08…; kosongkan lalu Simpan untuk menghapus">
                                    {(a) => <input {...a} className="fi-input" inputMode="tel" value={ubahHp.hp} onChange={(e) => setUbahHp({ ...ubahHp, hp: e.target.value })} />}
                                </FormField>
                                <Button type="submit" variant="primary" busy={sibuk === "hp"}>Simpan</Button>
                                <Button variant="tertiary" onClick={() => setUbahHp(null)}>Batal</Button>
                            </form>
                        )}
                        <ResponsiveTable<Tahan>
                            title={`SO ditahan · ${k.sales || "tanpa nama sales"}`} count={k.daftar.length}
                            columns={[
                                { key: "so", header: "SO", cell: (t) => <span className="fi-mono">{t.so}</span> },
                                { key: "toko", header: "Toko", cell: (t) => t.toko },
                                { key: "jenis", header: "Masalah", cell: (t) => <StatusBadge tone={t.jenis === "kredit" ? "neg" : "warn"}>{t.jenis === "kredit" ? "Kredit" : "Barang kurang"}</StatusBadge> },
                                { key: "nilai", header: "Nilai", align: "end", cell: (t) => <span className="fi-tnum">{rupiah(t.nilai)}</span> },
                                { key: "rincian", header: "Rincian", secondary: true, cell: (t) => <span className="fi-small">{rincian(t)}</span> },
                                { key: "sejak", header: "Ditahan sejak", secondary: true, cell: (t) => <span className="fi-small fi-tnum">{jam(t.sejak)}</span> },
                                { key: "status", header: "Status", cell: status },
                                ...(bolehRobot ? [{ key: "aksi", header: "Keputusan", cell: tombol }] : []),
                            ]}
                            rows={k.daftar} rowKey={(t) => `${t.jenis}-${t.soId}`}
                            mobileItem={(t) => <ListItem doc={`${t.so} · ${t.toko}`} meta={`${t.jenis === "kredit" ? "Kredit" : "Barang kurang"} · ${rincian(t)}`} amount={rupiah(t.nilai)} badge={status(t)} />}
                            empty={{ title: "Tidak ada SO ditahan" }}
                        />
                    </div>
                ))}
            </div>
            <ConfirmDialog open={Boolean(dialog)} onClose={() => setDialog(null)} tag={dialog?.t.jenis === "kredit" ? "Kredit" : "Barang kurang"}
                tone={dialog?.aksi === "batal" ? "negative" : "primary"}
                title={dialog ? `${dialog.aksi === "lanjut" ? "Lanjutkan" : "Batalkan"} ${dialog.t.so}?` : ""}
                confirmLabel={dialog?.aksi === "lanjut" ? "Lanjutkan SO" : "Batalkan SO"} factsAlign="start"
                facts={dialog ? [
                    ["Toko", `${dialog.t.toko} · ${rupiah(dialog.t.nilai)}`],
                    ["Sales", dialog.t.sales],
                    ["Yang dikerjakan robot", dialog.aksi === "lanjut"
                        ? (dialog.t.jenis === "kredit" ? "kredit disetujui di Dome, lalu SO lanjut ke alokasi/approve" : "SO di-approve dengan barang yang ada (tetap ditolak bila nilainya di bawah Rp75.000)")
                        : (dialog.t.jenis === "kredit" ? "SO ditolak di Cek kredit (803 Outstanding Invoice)" : "SO ditolak di Approve (907 Out of stock)")],
                    ["Kapan", "putaran robot berikutnya (paling lama 10 menit saat aktif)"],
                ] : []}
                onConfirm={async () => { if (!dialog) return; try { await kirim({ aksi: "tahan-putus", soId: dialog.t.soId, jenis: dialog.t.jenis, putusan: dialog.aksi }); setDialog(null); } finally { onBerubah(); } }} />
        </Section>
    );
}
