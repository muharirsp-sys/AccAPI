/*
 * Tujuan: Tab Hierarki Sales (Fiori S5, it05): SPV dan SM per salesman, dikelompokkan per SPV. Ubah = draf per baris, Simpan per
 *   baris lewat dialog (lama → baru dan akibatnya pada cakupan). Simpan dikunci bila daftar usang (muat ulang gagal/berjalan).
 *   Owner 13 Okt 2026: SPV/SM DIPILIH dari nama akun aktif ber-role itu (GET spvOptions/smOptions), bukan diketik — cakupan SPV/SM
 *   mencocokkan nama akun. Nilai tersimpan yang tidak cocok dengan akun mana pun tetap tampil sebagai opsi bertanda + peringatan baris.
 *   SR-2 (16 Okt 2026): kolom No HP per salesman (tujuan tombol WhatsApp Supervisor Review). PUT mengirim `noHp` HANYA bila diubah; server
 *   menormalkan dan menolak yang tidak sah dengan 400 NO_HP_TIDAK_SAH (kalimatnya tampil di dialog).
 * Caller: form-kontrol/FormKontrol.tsx (tab "hierarki"; peran admin/manager).
 * Dependensi: ../shared (Scope, ambilFk, tulisFk, useIzinFk), components/fiori/{core,interactive}, lib/tampil (KOSONG).
 * Main Functions: TabHierarki (default).
 * Side Effects: GET /api/form-kontrol/sales-profiles; PUT /api/form-kontrol/sales-profiles (payload sama; server menolak nama di luar akun
 *   dengan kalimat berkode yang tampil di dialog).
 * Owner 16 Nov 2026: per salesman tampil acuan wajah (foto + tanggal; diambil otomatis dari selfie check-in berwajah pertama) dan tombol
 *   Kosongkan acuan (POST /api/form-kontrol/wajah-acuan) bila acuannya keliru — check-in berikutnya menjadi acuan baru.
 * Owner 12 Des 2026: panel Ringkasan WA 16.30 (./RingkasanWa) di bawah daftar — grup WhatsApp per SPV/SM.
 */
"use client";

import { useCallback, useState } from "react";
import { Pencil, RefreshCw, Save } from "lucide-react";
import { Button, EmptyState, ErrorState, MessageStrip, Skeleton, Nama } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard, type Load } from "@/components/fiori/interactive";
import { kunciNama } from "@/lib/form-kontrol/constants";
import { normalHp } from "@/lib/form-kontrol/noo-aturan";
import { KOSONG, tanggalWita } from "@/lib/tampil";
import { ambilFk, tulisFk, useIzinFk, type Scope } from "../shared";
import RingkasanWa from "./RingkasanWa";
import { namaSaja } from "@/lib/nama";

interface Profile { salesCode: string; salesName: string; principle: string; branch: string; spvName: string | null; smName: string | null; noHp?: string | null;
    sumberOrder?: SumberOrder;
    /** Acuan wajah (owner 16 Nov 2026); null = belum ada; undefined = tidak terbaca / server lama. */
    wajahAcuan?: { fotoUrl: string; dibuatPada: string } | null }
/** Dua tipe sales (owner 13 Nov 2026): tempat salesman menginput order — menentukan langkah Status kunjungan dan kontrol di Supervisor Review. */
type SumberOrder = "accapi" | "principal";
const LABEL_SUMBER: Record<SumberOrder, string> = { accapi: "Input di AccAPI/Accurate", principal: "Input di sistem principal" };
type Edit = { spvName: string; smName: string; noHp: string; sumberOrder: SumberOrder };
type Data = { rows: Profile[]; spv: string[]; sm: string[] };
const TANPA_SPV = "Belum diatur";
const PERAN = ["spv", "sm"] as const;
const NAMA = { spv: "spvName", sm: "smName" } as const;
const LABEL = { spv: "SPV", sm: "SM" } as const;
const teks = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/** Opsi akun yang cocok (kunciNama) dengan nilai; "" = kosong; undefined = nilai tidak cocok dengan akun mana pun. */
/** No HP dibandingkan dalam bentuk kanonik server (08…); isian tak sah dibandingkan apa adanya (server yang menolaknya). */
const hpKanonik = (v: string) => normalHp(v) ?? v.trim();
const cocokAkun = (v: string, opsi: string[]) => (!v.trim() ? "" : opsi.find((o) => kunciNama(o) === kunciNama(v)));

export default function TabHierarki({ scope }: { scope: Scope }) {
    void scope; // tab admin; server memeriksa cakupan global sendiri (allowedSalesCodes === null)
    const izin = useIzinFk("manage");
    const [load, muatUlang] = useLoad(useCallback(
        (): Promise<Load<Data>> => ambilFk("/api/form-kontrol/sales-profiles",
            (j) => ({ rows: (j.rows ?? []) as Profile[], spv: teks(j.spvOptions), sm: teks(j.smOptions) }), "Struktur tim belum berhasil dimuat."), []));
    const [edits, setEdits] = useState<Record<string, Edit>>({});
    const [simpan, setSimpan] = useState<Profile | null>(null);
    const [resetWajah, setResetWajah] = useState<Profile | null>(null);
    const [sukses, setSukses] = useState("");

    const profiles = load.data?.rows ?? [];
    const opsi = { spv: load.data?.spv ?? [], sm: load.data?.sm ?? [] };
    const nilai = (p: Profile): Edit => edits[p.salesCode] ?? { spvName: p.spvName ?? "", smName: p.smName ?? "", noHp: p.noHp ?? "", sumberOrder: p.sumberOrder ?? "accapi" };
    const sumberBerubah = (p: Profile, e: Edit) => e.sumberOrder !== (p.sumberOrder ?? "accapi");
    // Nama dibandingkan lewat kunciNama (trim + tanpa beda huruf), sama dengan server: ejaan lama "adnan" yang disimpan server sebagai ejaan
    // akun "ADNAN" bukan perubahan (tanpa ini baris tetap "Draf" sesudah tersimpan).
    const noHpBerubah = (p: Profile, e: Edit) => hpKanonik(e.noHp) !== (p.noHp ?? "");
    const berubah = (p: Profile) => { const e = edits[p.salesCode]; return Boolean(e) && (kunciNama(e.spvName) !== kunciNama(p.spvName) || kunciNama(e.smName) !== kunciNama(p.smName) || noHpBerubah(p, e) || sumberBerubah(p, e)); };
    const nDraf = profiles.filter(berubah).length;
    useUnsavedGuard(nDraf > 0);
    const kunci = izin ?? (load.status !== "siap" ? "Tunggu daftar selesai dimuat ulang." : undefined);

    const grup = new Map<string, Profile[]>();
    for (const p of profiles) { const k = p.spvName?.trim() || TANPA_SPV; grup.set(k, [...(grup.get(k) ?? []), p]); }
    const kunciGrup = [...grup.keys()].sort((a, b) => (a === TANPA_SPV ? 1 : b === TANPA_SPV ? -1 : a.localeCompare(b)));
    const ubah = (p: Profile, patch: Partial<Edit>) => { setEdits((prev) => ({ ...prev, [p.salesCode]: { ...nilai(p), ...patch } })); setSukses(""); };

    let isi;
    if (!load.data && load.status === "galat") isi = <ErrorState title="Struktur tim belum berhasil dimuat" message={(load.error ?? "").replace("Struktur tim belum berhasil dimuat.", "").trim() || undefined} onRetry={muatUlang} />;
    else if (!load.data) isi = <Skeleton rows={6} label="Memuat struktur tim" />;
    else if (profiles.length === 0) isi = <EmptyState title="Belum ada profil sales" message="Profil sales dibuat saat akun salesman dihubungkan. Sesudah itu SPV dan SM-nya bisa diatur di sini." />;
    else isi = (
        <div className={load.status === "memuat" ? "fi-busy grid gap-3" : "grid gap-3"} aria-busy={load.status === "memuat" || undefined}>
            {load.status === "galat" && (
                <MessageStrip tone="neg" title="Gagal memuat ulang.">
                    {(load.error ?? "").replace("Struktur tim belum berhasil dimuat.", "").trim()} Yang tampil adalah hasil sebelumnya, jadi belum bisa disimpan.{" "}
                    <button type="button" className="fi-btn fi-btn--tertiary" onClick={muatUlang}>Coba lagi</button>
                </MessageStrip>
            )}
            {kunciGrup.map((k) => {
                const anggota = grup.get(k)!;
                const sm = anggota[0]?.smName;
                return (
                    <details key={k} open className="fi-sect">
                        <summary className="flex flex-wrap items-center gap-2 px-4" style={{ minHeight: 44, cursor: "pointer" }}>
                            <b>{k === TANPA_SPV ? "SPV belum diatur" : k}</b>
                            {sm && <span className="fi-small fi-subtle">SM: {sm}</span>}
                            <span className="fi-small fi-subtle">{anggota.length} salesman</span>
                        </summary>
                        <ul className="grid" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                            {anggota.map((p) => {
                                const e = nilai(p);
                                const draf = berubah(p);
                                return (
                                    <li key={p.salesCode} className="grid items-end gap-3 border-t px-4 py-3 lg:grid-cols-[minmax(10rem,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]" style={{ borderColor: "var(--line)" }}>
                                        <div className="min-w-0">
                                            <b className="fi-small"><Nama tanpaKode>{p.salesName}</Nama></b>
                                            <span className="fi-codes">{p.salesCode} · {p.principle}</span>
                                            {draf && <span className="fi-draft"><Pencil className="fi-icon" aria-hidden />Draf</span>}
                                            {p.wajahAcuan !== undefined && (
                                                <span className="fi-small fi-subtle" style={{ display: "block" }}>
                                                    {p.wajahAcuan ? <>Wajah acuan {tanggalWita(p.wajahAcuan.dibuatPada)} · <a href={p.wajahAcuan.fotoUrl} target="_blank" rel="noopener noreferrer">lihat foto</a>
                                                        {" · "}<button type="button" className="fi-btn fi-btn--tertiary" style={{ padding: 0 }}
                                                            disabled={Boolean(izin)} onClick={() => setResetWajah(p)}>Kosongkan</button></>
                                                        : "Wajah acuan: dari selfie check-in berikutnya"}
                                                </span>
                                            )}
                                        </div>
                                        {PERAN.map((k) => {
                                            const v = e[NAMA[k]];
                                            const akun = cocokAkun(v, opsi[k]);
                                            return (
                                                <FormField key={k} label={`${LABEL[k]} ${p.salesName}`}>{(a) => (
                                                    <select {...a} className="fi-input" value={akun ?? v}
                                                        onChange={(ev) => ubah(p, k === "spv" ? { spvName: ev.target.value } : { smName: ev.target.value })}>
                                                        <option value="">Belum dipilih</option>
                                                        {akun === undefined && <option value={v}>{v.trim()} (tidak cocok dengan akun)</option>}
                                                        {opsi[k].map((n) => <option key={n} value={n}>{n}</option>)}
                                                    </select>
                                                )}</FormField>
                                            );
                                        })}
                                        <FormField label={`No HP ${p.salesName}`}>{(a) => (
                                            <input {...a} className="fi-input" type="tel" inputMode="tel" autoComplete="off" placeholder="08…"
                                                value={e.noHp} onChange={(ev) => ubah(p, { noHp: ev.target.value })} />
                                        )}</FormField>
                                        <FormField label={`Tipe input order ${p.salesName}`}>{(a) => (
                                            <select {...a} className="fi-input" value={e.sumberOrder} onChange={(ev) => ubah(p, { sumberOrder: ev.target.value as SumberOrder })}>
                                                {(Object.keys(LABEL_SUMBER) as SumberOrder[]).map((s) => <option key={s} value={s}>{LABEL_SUMBER[s]}</option>)}
                                            </select>
                                        )}</FormField>
                                        <Button variant={draf ? "primary" : "secondary"} icon={<Save className="fi-icon" aria-hidden />}
                                            disabled={!draf || Boolean(kunci)} disabledReason={kunci ?? "Belum ada perubahan"} onClick={() => setSimpan(p)}>
                                            Simpan
                                        </Button>
                                        {PERAN.filter((k) => cocokAkun(e[NAMA[k]], opsi[k]) === undefined).map((k) => (
                                            <div key={k} style={{ gridColumn: "1 / -1" }}>
                                                <MessageStrip tone="warn" title={`${LABEL[k]} "${e[NAMA[k]].trim()}"`}>
                                                    tidak cocok dengan akun {LABEL[k]} mana pun, jadi {LABEL[k]} ini tidak melihat timnya. Pilih akun {LABEL[k]} dari daftar lalu simpan.
                                                </MessageStrip>
                                            </div>
                                        ))}
                                    </li>
                                );
                            })}
                        </ul>
                    </details>
                );
            })}
        </div>
    );

    const target = simpan ? nilai(simpan) : null;
    return (
        <>
            <div className="fi-page-bar">
                <h2 className="fi-title-2">Struktur Tim</h2>
                {nDraf > 0 && <span className="fi-draft"><Pencil className="fi-icon" aria-hidden />{nDraf} perubahan belum disimpan</span>}
                <span className="fi-spacer" />
                <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang}>Muat ulang</Button>
            </div>
            <p className="fi-small fi-muted">SPV dan SM menentukan siapa yang bisa melihat data tiap salesman. Akun SPV dan SM dibuat di User dan Izin.</p>
            <details><summary>Arti tipe input order</summary><p className="fi-small">Salesman yang menginput order di sistem principal diminta mengisi nomor ordernya saat kunjungan. Ordernya yang belum jadi faktur Accurate tampil di Supervisor Review.</p></details>
            {kunci && <p className="fi-small fi-why">{kunci}</p>}
            {sukses && <MessageStrip tone="pos" title={sukses} onClose={() => setSukses("")} />}
            {isi}
            <RingkasanWa />
            <ConfirmDialog
                open={resetWajah !== null}
                onClose={() => setResetWajah(null)}
                title={`Kosongkan wajah acuan ${namaSaja(resetWajah?.salesName ?? "")}?`}
                description="Selfie check-in berikutnya dari salesman ini menjadi wajah acuan baru. Pastikan yang check-in berikutnya memang salesman ini."
                facts={resetWajah ? [["Salesman", `${namaSaja(resetWajah.salesName)} · ${resetWajah.salesCode}`],
                    ["Acuan sekarang", resetWajah.wajahAcuan ? tanggalWita(resetWajah.wajahAcuan.dibuatPada) : KOSONG]] : []}
                confirmLabel="Kosongkan"
                confirmDisabled={izin}
                onConfirm={async () => {
                    const p = resetWajah!;
                    await tulisFk("/api/form-kontrol/wajah-acuan", { body: { salesCode: p.salesCode }, gagal: "Wajah acuan belum dikosongkan." });
                    setResetWajah(null);
                    setSukses(`Wajah acuan ${namaSaja(p.salesName)} dikosongkan. Selfie check-in berikutnya menjadi acuan.`);
                    muatUlang();
                }}
            />
            <ConfirmDialog
                open={simpan !== null}
                onClose={() => setSimpan(null)}
                title={`Ubah struktur tim ${namaSaja(simpan?.salesName ?? "")}?`}
                description="Langsung berlaku: SPV dan SM baru bisa melihat data salesman ini, yang lama tidak lagi."
                facts={simpan && target ? [
                    ["Salesman", `${namaSaja(simpan.salesName)} · ${simpan.salesCode}`],
                    ["SPV", `${simpan.spvName ?? KOSONG} → ${target.spvName.trim() || KOSONG}`],
                    ["SM", `${simpan.smName ?? KOSONG} → ${target.smName.trim() || KOSONG}`],
                    ...(noHpBerubah(simpan, target) ? [["No HP", `${simpan.noHp ?? KOSONG} → ${target.noHp.trim() || KOSONG}`] as [string, string]] : []),
                    ...(sumberBerubah(simpan, target) ? [["Tipe input order", `${LABEL_SUMBER[simpan.sumberOrder ?? "accapi"]} → ${LABEL_SUMBER[target.sumberOrder]}`] as [string, string]] : []),
                ] : []}
                confirmLabel="Simpan"
                confirmDisabled={kunci}
                onConfirm={async () => {
                    const p = simpan!;
                    const e = nilai(p);
                    const gagal = "Struktur tim belum tersimpan.";
                    const hp = noHpBerubah(p, e);
                    const sumber = sumberBerubah(p, e);
                    try {
                        await tulisFk("/api/form-kontrol/sales-profiles", {
                            method: "PUT",
                            // noHp hanya dikirim bila diubah: menyimpan SPV/SM tidak menyentuh nomor; "" = hapus (server: null).
                            body: { salesCode: p.salesCode, spvName: e.spvName.trim() || null, smName: e.smName.trim() || null, ...(hp ? { noHp: e.noHp.trim() || null } : {}),
                                ...(sumber ? { sumberOrder: e.sumberOrder } : {}) },
                            gagal,
                        });
                    } catch (err) {
                        // 400 tanpa kalimat dari server (hanya kode NO_HP_TIDAK_SAH) tetap harus terbaca di dialog.
                        if (hp && (err as { status?: number }).status === 400 && (err as Error).message === gagal) throw new Error(`${gagal} No HP salah: tulis nomor seluler Indonesia berbentuk 08… (10–13 angka).`);
                        throw err;
                    }
                    setSimpan(null);
                    // Isian tidak dibuang: sampai daftar termuat ulang baris tetap menampilkan nilai baru (lalu tidak lagi "Draf").
                    setSukses(`Struktur tim ${namaSaja(p.salesName)} tersimpan.`);
                    muatUlang();
                }}
            />
        </>
    );
}
