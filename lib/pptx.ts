/*
 * Tujuan: Menulis berkas PowerPoint (.pptx) dari daftar slide berisi kalimat, batang, dan tabel (owner Q254). Tabel dan batangnya bentuk asli PowerPoint, jadi bisa disunting sebelum rapat. Isi yang tidak muat
 *   dilanjutkan di halaman berikutnya. Tanpa pustaka tambahan.
 * Caller: app/api/profil-principal/rapat, lib/manajemen/berkas. Uji: ./pptx.test.ts. Dependensi: node:zlib. Main Functions: buatPptx, zip. Side Effects: tidak ada.
 */
import { crc32, deflateRawSync } from "node:zlib";

export type TabelSlide = { kolom: readonly string[]; /** Nomor kolom yang rata kanan. */ kanan: readonly number[]; baris: readonly (readonly string[])[] };
export type Slide = { judul: string; kalimat: readonly string[]; tabel?: TabelSlide; batang?: readonly { label: string; nilai: number; teks: string }[]; catatan?: string };
export type Berkas = { judul: string; subjudul: string; /** Ditulis di kaki tiap slide. */ kaki: string; slide: readonly Slide[] };

// ---------------------------------------------------------------- ZIP
/** Isi ZIP dengan tanggal tetap, supaya berkas yang isinya sama juga sama. */
export function zip(isi: readonly (readonly [string, string])[]): Buffer {
    const badan: Buffer[] = [], pusat: Buffer[] = [];
    let letak = 0;
    for (const [nama, teks] of isi) {
        const n = Buffer.from(nama, "utf8"), asli = Buffer.from(teks, "utf8"), padat = deflateRawSync(asli), k = Buffer.alloc(30), p = Buffer.alloc(46);
        k.writeUInt32LE(0x04034b50, 0); k.writeUInt16LE(20, 4); k.writeUInt16LE(0x0800, 6); k.writeUInt16LE(8, 8); k.writeUInt16LE(0x5a21, 12);
        k.writeUInt32LE(crc32(asli), 14); k.writeUInt32LE(padat.length, 18); k.writeUInt32LE(asli.length, 22); k.writeUInt16LE(n.length, 26);
        p.writeUInt32LE(0x02014b50, 0); p.writeUInt16LE(20, 4); k.copy(p, 6, 4, 30); p.writeUInt32LE(letak, 42);
        badan.push(k, n, padat); pusat.push(p, n); letak += 30 + n.length + padat.length;
    }
    const daftar = Buffer.concat(pusat), akhir = Buffer.alloc(22);
    akhir.writeUInt32LE(0x06054b50, 0); akhir.writeUInt16LE(isi.length, 8); akhir.writeUInt16LE(isi.length, 10); akhir.writeUInt32LE(daftar.length, 12); akhir.writeUInt32LE(letak, 16);
    return Buffer.concat([...badan, daftar, akhir]);
}

// ---------------------------------------------------------------- bentuk slide (EMU, 16:9)
const L = 12_192_000, T = 6_858_000, TEPI = 609_600, LEBAR = L - 2 * TEPI, ATAS = 1_371_600, BAWAH = 6_217_920;
const WARNA = { tinta: "1F2933", redup: "5B6770", garis: "D5DADF", utama: "0B6BCB", dasar: "F3F6F9" } as const;
/** Karakter kendali tidak sah di XML dan membuat PowerPoint menolak berkasnya. */
const x = (t: string) => t.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
type Gaya = { pt: number; warna?: string; tebal?: boolean; rata?: "l" | "r" | "ctr"; jarak?: number };
const paragraf = (t: string, g: Gaya) => `<a:p><a:pPr algn="${g.rata ?? "l"}">${g.jarak ? `<a:spcAft><a:spcPts val="${g.jarak * 100}"/></a:spcAft>` : ""}</a:pPr><a:r><a:rPr lang="id-ID" sz="${g.pt * 100}"${g.tebal ? ' b="1"' : ""} dirty="0"><a:solidFill><a:srgbClr val="${g.warna ?? WARNA.tinta}"/></a:solidFill></a:rPr><a:t>${x(t)}</a:t></a:r></a:p>`;
const kotak = (id: number, nama: string, k: readonly [number, number, number, number], isi: string, x2: { judul?: boolean; tengah?: boolean; isi?: string } = {}) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${x(nama)}"/><p:cNvSpPr${x2.judul ? "" : ' txBox="1"'}/><p:nvPr>${x2.judul ? '<p:ph type="title"/>' : ""}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${k[0]}" y="${k[1]}"/><a:ext cx="${k[2]}" cy="${k[3]}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${x2.isi ? `<a:solidFill><a:srgbClr val="${x2.isi}"/></a:solidFill>` : "<a:noFill/>"}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${x2.tengah ? "ctr" : "t"}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${isi || '<a:p><a:endParaRPr lang="id-ID"/></a:p>'}</p:txBody></p:sp>`;

/** Perkiraan lebar teks. Huruf besar dan angka lebih lebar; nama barang hampir selalu ditulis dengan huruf besar. */
const lebarTeks = (t: string, pt: number) => [...t].reduce((n, h) => n + (/[\p{Lu}\d]/u.test(h) ? 0.62 : 0.52), 0) * pt * 12_700;
/** Tinggi teks sesudah dibungkus pada lebar itu, dipakai untuk menaruh isi di bawahnya tanpa bertumpuk. */
const tinggiTeks = (t: string, pt: number, lebar: number) => Math.ceil(Math.max(1, Math.ceil(lebarTeks(t, pt) * 1.05 / lebar)) * pt * 12_700 * 1.2);
const PT = 16, SELA = 6 * 12_700, JARAK = 120_000, CATATAN = 340_000, SEL = 60_960, tinggiKalimat = (k: string) => tinggiTeks(k, PT, LEBAR) + SELA;
type Tabel = TabelSlide & { lebar: readonly number[]; pt: number };
/** Satu halaman yang isinya sudah pasti muat. */
type Halaman = { judul: string; kalimat: string[]; batang?: Slide["batang"]; tinggiBatang?: number; tabel?: Tabel; catatan?: string };
const tinggiBaris = (b: readonly string[], t: Tabel) => Math.max(330_000, ...t.lebar.map((l, i) => tinggiTeks(b[i] ?? "", t.pt, l - 2 * SEL) + 72_000));
/** Kalimat yang lebih panjang dari satu halaman dipecah di antara katanya. */
const pecahKalimat = (k: string) => { const h = [""]; for (const w of k.split(" ")) { if (h[h.length - 1].length + w.length > 1200) h.push(""); h[h.length - 1] += `${h[h.length - 1] ? " " : ""}${w.slice(0, 1200)}`; } return h; };
/** Isi yang tidak muat di satu halaman dilanjutkan di halaman berikutnya, tidak pernah dibuang atau ditumpuk. */
function bagiHalaman(s: Slide): Halaman[] {
    const hasil: Halaman[] = [], penuh = BAWAH - ATAS - (s.catatan ? CATATAN : 0), baru = (): Halaman => ({ judul: hasil.length ? `${s.judul} (lanjutan)` : s.judul, kalimat: [] });
    let kini = baru(), sisa = penuh;
    const terisi = () => kini.kalimat.length > 0 || Boolean(kini.batang || kini.tabel), tutup = () => { hasil.push(kini); kini = baru(); sisa = penuh; };
    for (const k of s.kalimat.flatMap(pecahKalimat)) { const t = tinggiKalimat(k); if (t > sisa && terisi()) tutup(); kini.kalimat.push(k); sisa -= t; }
    if (kini.kalimat.length) sisa -= JARAK;
    if (s.batang?.length) {
        if (s.batang.length * 300_000 > sisa && terisi()) tutup();
        kini.batang = s.batang; kini.tinggiBatang = Math.min(sisa, s.batang.length * 460_000); sisa -= kini.tinggiBatang + JARAK;
    }
    if (s.tabel) {
        // Kolom pertama mendapat ruang terbanyak; sisanya menurut isi terpanjangnya. Lebarnya sama di semua halaman lanjutannya.
        const { kolom, baris } = s.tabel, berat = kolom.map((k, i) => Math.min(i === 0 ? 44 : 24, Math.max(k.length, ...baris.map((b) => (b[i] ?? "").length), 8))), total = berat.reduce((a, b) => a + b, 0), t: Tabel = { ...s.tabel, lebar: berat.map((b) => Math.floor((LEBAR * b) / total)), pt: baris.length > 8 ? 11 : 12 };
        for (let i = 0; i < baris.length || i === 0;) {
            let n = 0, ruang = sisa - tinggiBaris(kolom, t);
            while (i + n < baris.length && ruang >= tinggiBaris(baris[i + n], t)) ruang -= tinggiBaris(baris[i + n++], t);
            if (n < Math.min(3, baris.length - i) && terisi()) { tutup(); continue; }
            n = Math.max(1, n);
            kini.tabel = { ...t, baris: baris.slice(i, i + n) }; sisa = ruang; i += n;
            if (i < baris.length) tutup();
        }
    }
    if (s.catatan) kini.catatan = s.catatan;
    return [...hasil, kini];
}
function isiTabel(id: number, t: Tabel, y: number): string {
    const sel = (isi: string, i: number, kepala: boolean) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paragraf(isi, { pt: t.pt, tebal: kepala, warna: kepala ? WARNA.redup : WARNA.tinta, rata: t.kanan.includes(i) ? "r" : "l" })}</a:txBody><a:tcPr marL="${SEL}" marR="${SEL}" marT="36000" marB="36000" anchor="ctr"><a:lnL w="0"><a:noFill/></a:lnL><a:lnR w="0"><a:noFill/></a:lnR><a:lnT w="0"><a:noFill/></a:lnT><a:lnB w="9525"><a:solidFill><a:srgbClr val="${WARNA.garis}"/></a:solidFill></a:lnB>${kepala ? `<a:solidFill><a:srgbClr val="${WARNA.dasar}"/></a:solidFill>` : "<a:noFill/>"}</a:tcPr></a:tc>`;
    const satu = (b: readonly string[], kepala: boolean) => `<a:tr h="${tinggiBaris(b, t)}">${t.kolom.map((_, i) => sel(b[i] ?? "", i, kepala)).join("")}</a:tr>`, tinggi = [t.kolom, ...t.baris].reduce((n, b) => n + tinggiBaris(b, t), 0);
    return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Tabel"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${TEPI}" y="${y}"/><a:ext cx="${LEBAR}" cy="${tinggi}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${t.lebar.map((n) => `<a:gridCol w="${n}"/>`).join("")}</a:tblGrid>${satu(t.kolom, true)}${t.baris.map((b) => satu(b, false)).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}
function isiBatang(id: number, b: NonNullable<Slide["batang"]>, y: number, tinggi: number): string {
    const maks = Math.max(...b.map((r) => r.nilai), 1), kiri = 1_700_000, kanan = 1_900_000, langkah = Math.min(460_000, Math.floor(tinggi / b.length)), tebal = Math.floor(langkah * 0.55), ruang = LEBAR - kiri - kanan;
    return b.map((r, i) => {
        const atas = y + i * langkah, w = Math.max(12_700, Math.round((ruang * Math.max(0, r.nilai)) / maks));
        return kotak(id + i * 3, "Label", [TEPI, atas, kiri - 120_000, langkah], paragraf(r.label, { pt: 12, warna: WARNA.redup }), { tengah: true }) + kotak(id + i * 3 + 1, "Batang", [TEPI + kiri, atas + Math.floor((langkah - tebal) / 2), w, tebal], "", { isi: WARNA.utama }) + kotak(id + i * 3 + 2, "Nilai", [TEPI + kiri + w + 100_000, atas, kanan - 100_000, langkah], paragraf(r.teks, { pt: 12, tebal: true }), { tengah: true });
    }).join("");
}
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"', XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const POHON = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const slideXml = (isi: string) => `${XML}<p:sld ${NS}><p:cSld><p:spTree>${POHON}${isi}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
function satuSlide(s: Halaman, kaki: string, nomor: number, jumlah: number): string {
    const tinggi = s.kalimat.reduce((n, k) => n + tinggiKalimat(k), 0), y = ATAS + tinggi + (s.kalimat.length ? JARAK : 0);
    const bagian = [kotak(2, "Judul", [TEPI, 457_200, LEBAR, 640_080], paragraf(s.judul, { pt: 28, tebal: true }), { judul: true, tengah: true })];
    if (s.kalimat.length) bagian.push(kotak(3, "Isi", [TEPI, ATAS, LEBAR, tinggi], s.kalimat.map((k) => paragraf(k, { pt: PT, jarak: 6 })).join("")));
    if (s.batang?.length) bagian.push(isiBatang(20, s.batang, y, s.tinggiBatang!));
    if (s.tabel) bagian.push(isiTabel(10, s.tabel, y + (s.batang?.length ? s.tinggiBatang! + JARAK : 0)));
    if (s.catatan) bagian.push(kotak(11, "Catatan", [TEPI, BAWAH - 280_000, LEBAR, 280_000], paragraf(s.catatan, { pt: 11, warna: WARNA.redup })));
    bagian.push(kotak(12, "Kaki", [TEPI, 6_370_320, LEBAR - 900_000, 240_000], paragraf(kaki, { pt: 10, warna: WARNA.redup })), kotak(13, "Halaman", [L - TEPI - 800_000, 6_370_320, 800_000, 240_000], paragraf(`${nomor} dari ${jumlah}`, { pt: 10, warna: WARNA.redup, rata: "r" })));
    return slideXml(bagian.join(""));
}
const TIPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", rels = (r: readonly (readonly [string, string, string])[]) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${r.map(([id, t, ke]) => `<Relationship Id="${id}" Type="${t.startsWith("http") ? t : `${TIPE}/${t}`}" Target="${ke}"/>`).join("")}</Relationships>`;
const WARNA_TEMA = ["dk1:1F2933", "lt1:FFFFFF", "dk2:5B6770", "lt2:F3F6F9", "accent1:0B6BCB", "accent2:2F855A", "accent3:B7791F", "accent4:C53030", "accent5:5B6770", "accent6:1F2933", "hlink:0B6BCB", "folHlink:5B6770"].map((w) => { const [n, v] = w.split(":"); return `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`; }).join("");
const GARIS_TEMA = '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>', ISI_TEMA = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', EFEK = "<a:effectStyle><a:effectLst/></a:effectStyle>", HURUF = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/>';
const TEMA = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="AccAPI"><a:themeElements><a:clrScheme name="AccAPI">${WARNA_TEMA}</a:clrScheme><a:fontScheme name="AccAPI"><a:majorFont>${HURUF}</a:majorFont><a:minorFont>${HURUF}</a:minorFont></a:fontScheme><a:fmtScheme name="AccAPI"><a:fillStyleLst>${ISI_TEMA.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${GARIS_TEMA.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${EFEK.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${ISI_TEMA.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const INDUK = `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${POHON}${kotak(2, "Judul", [TEPI, 457_200, LEBAR, 640_080], "", { judul: true, tengah: true })}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;
const TATA = `${XML}<p:sldLayout ${NS} type="titleOnly" preserve="1"><p:cSld name="Judul dan isi"><p:spTree>${POHON}${kotak(2, "Judul", [TEPI, 457_200, LEBAR, 640_080], "", { judul: true, tengah: true })}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

export function buatPptx(b: Berkas): Buffer {
    const sampul = slideXml(kotak(2, "Judul", [TEPI, 1_600_000, LEBAR, 1_700_000], paragraf(b.judul, { pt: lebarTeks(b.judul, 40) > 1.8 * LEBAR ? 28 : 40, tebal: true }), { judul: true, tengah: true }) + kotak(3, "Keterangan", [TEPI, 3_400_000, LEBAR, 700_000], paragraf(b.subjudul, { pt: 18, warna: WARNA.redup })) + kotak(4, "Kaki", [TEPI, 6_370_320, LEBAR, 240_000], paragraf(b.kaki, { pt: 10, warna: WARNA.redup })));
    const halaman = b.slide.flatMap(bagiHalaman), semua = [sampul, ...halaman.map((s, i) => satuSlide(s, b.kaki, i + 2, halaman.length + 1))], bagian = "application/vnd.openxmlformats-officedocument.presentationml";
    return zip([
        ["[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="${bagian}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${bagian}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${bagian}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${semua.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${bagian}.slide+xml"/>`).join("")}</Types>`],
        ["_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]])],
        ["docProps/core.xml", `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(b.judul)}</dc:title></cp:coreProperties>`],
        ["ppt/presentation.xml", `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${semua.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${L}" cy="${T}"/><p:notesSz cx="${T}" cy="${L}"/></p:presentation>`],
        ["ppt/_rels/presentation.xml.rels", rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "theme", "theme/theme1.xml"], ...semua.map((_, i) => [`rId${i + 3}`, "slide", `slides/slide${i + 1}.xml`] as const)])],
        ["ppt/theme/theme1.xml", TEMA], ["ppt/slideMasters/slideMaster1.xml", INDUK], ["ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]])],
        ["ppt/slideLayouts/slideLayout1.xml", TATA], ["ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]])],
        ...semua.flatMap((s, i) => [[`ppt/slides/slide${i + 1}.xml`, s], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]])]] as const),
    ]);
}
