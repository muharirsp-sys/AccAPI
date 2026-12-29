/*
 * Tujuan: Aturan penulisan nama barang yang enak dibaca (owner 29 Des 2026): kata ditulis utuh, urutannya selalu merek, jenis, varian, ukuran, isi per karton, kemasan, promo.
 *   Contoh: "AB BCL REF MELATI 100 ML X24PCH" menjadi "ANGGREK BIRU BODY CLEANSER REFILL MELATI 100ML X 24 PCH".
 * Caller: ./struktur, ./uraikan, ./engine, ./banding, ./service. Dependensi: lib/pusat-barang/aturan (samaKata). Main Functions: perjelas, rapikanNama, kataSama, kataNomor, tandaHilang. Uji: ./nama.test.ts. Side Effects: tidak ada.
 *
 * Singkatan di nama lama berasal dari batas 50 huruf program sebelum Accurate; Accurate menampung 255 huruf. Kepanjangannya dibaca dari nama barang principal di form master, bukan ditebak.
 * Yang artinya tidak terbukti (misalnya DW, MTP, SKW) sengaja tidak ada di sini, jadi dibiarkan seperti aslinya.
 * Kode di ujung nama ("1234567"AB01) tidak pernah diubah: Pusat Barang dan laporan Puratos mencocokkan barang dari situ.
 */
import { samaKata } from "@/lib/pusat-barang/aturan";

/** Kata yang sama, atau singkatannya tanpa huruf hidup (SHMP = SHAMPOO). ROSE dan ROSEMARY, COCO dan COCONUT, BLUE dan BLUEBERRY adalah kata yang berbeda walaupun hurufnya berurutan.
 *  Kata tiga huruf ber-Y (DRY, SKY, SPY) adalah kata utuh, jadi DRY bukan singkatan DAIRY. */
export const kataSama = (a: string, b: string) => a === b || (samaKata(a, b) && !/[AIUEO]|^(?=.*Y).{3}$/.test(a.length < b.length ? a : b));

/** Berlaku di semua principal. "B.MIST" mengenali B.MIST dan B. MIST; "B MIST" tidak, supaya VITAMIN C GEL tidak terbaca C.GEL. Yang ditulis berspasi ("P DEO") mengenali titik maupun spasi. */
const UMUM = `SHMP=SHAMPOO;SHAMPO=SHAMPOO;COND=CONDITIONER;LTN=LOTION;LOT=LOTION;LATION=LOTION;SHWR=SHOWER;SHWGL=SHOWER GEL;WSH=WASH;WTR=WATER;LIQ=LIQUID;VIT=VITAMIN;VITC=VITAMIN C;COLG=COLOGNE;COLGNE=COLOGNE;FRAG=FRAGRANCE;CRM=CREAM
B.MIST=BODY MIST;B.WASH=BODY WASH;B.SPLASH=BODY SPLASH;B.SPL=BODY SPLASH;B.SPRAY=BODY SPRAY;B.SCRUB=BODY SCRUB;H.MASK=HAIR MASK;H.TONIC=HAIR TONIC;H.VIT=HAIR VITAMIN;HVIT=HAIR VITAMIN;H.TREATMENT=HAIR TREATMENT;H.RECOVERY=HAIR RECOVERY;H.LOT=HAIR LOTION;F.WASH=FACE WASH;T.PASTE=TOOTHPASTE;TOOTH PASTE=TOOTHPASTE;T.BRUSH=TOOTHBRUSH;G.TEA=GREEN TEA;A.VERA=ALOE VERA;ALOE.V=ALOE VERA;S.BERRY=STRAWBERRY;STRAWBERY=STRAWBERRY;J.NIPIS=JERUK NIPIS;S.STEEL=STAINLESS STEEL;AIO=ALL IN ONE
YOG=YOGHURT;ORI=ORIGINAL;EKO=EKONOMIS;PWR=POWER;RYL=ROYAL;MDNGHT=MIDNIGHT;WTH=WITH;BLK=BLACK;WHT=WHITE;SNTZR=SANITIZER;MSHRM=MUSHROOM;SLFR=SULFUR;SLKY=SILKY;CLN=CLEAN;CLEN=CLEAN;PROT=PROTECT;NAT=NATURAL;GLW=GLOW;FRSH=FRESH;LMN=LEMON;SWET=SWEET;JMBO=JUMBO;AVO=AVOCADO;ALM=ALMOND;CHARC=CHARCOAL;SCNTD=SCENTED;BRWN=BROWN;PURPL=PURPLE;GOLDN=GOLDEN;TWINKL=TWINKLE;STRWB=STRAWBERRY;STRWBRY=STRAWBERRY;STRWBRRY=STRAWBERRY;CNUT=COCONUT;JSMIN=JASMINE;CRMEL=CARAMEL;CAPT=CAPTAIN;PDS=PEDAS;PDAS=PEDAS;NMPOL=NAMPOL;AYM=AYAM
BND=BANDED;BDD=BANDED;BNDED=BANDED;BANDD=BANDED;PRMO=PROMO
JASMNE=JASMINE;JASMIN=JASMINE;CHERY=CHERRY;CERY=CHERRY;BERY=BERRY;BRY=BERRY;BLOSOM=BLOSSOM;BLSOM=BLOSSOM;BLSM=BLOSSOM;LVENDER=LAVENDER;LVNDR=LAVENDER;COFEE=COFFEE;COFFE=COFFEE;COKIES=COOKIES;CHESE=CHEESE;BUTTERCHESE=BUTTER CHEESE;CAPCINO=CAPPUCINO;CLASIC=CLASSIC;CLSIC=CLASSIC;PINEAPLE=PINEAPPLE;PEPERMINT=PEPPERMINT;JAPANASE=JAPANESE;CRSPY=CRISPY;ESENTIAL=ESSENTIAL;ESST=ESSENTIAL;EXCELENT=EXCELLENT;MOISTURZR=MOISTURIZER;HABBATUSAUDA=HABBATUSSAUDA;HABATUSSAUDA=HABBATUSSAUDA;BRIGHTENGING=BRIGHTENING;SPRED=SPREAD;POOLISH=POLISH;SEAFODD=SEAFOOD;EXRACT=EXTRACT;FILING=FILLING;ORANE=ORANGE;MANGGO=MANGO;SMOOOTH=SMOOTH;CHERFUL=CHEERFUL;CINDERELA=CINDERELLA;POWEPUFF=POWERPUFF;CHAMOMIL=CHAMOMILE;CAMMOMILE=CHAMOMILE;HAZLNUT=HAZELNUT;HZLNUT=HAZELNUT;HUZELNUT=HAZELNUT;HAZLTEA=HAZELTEA;CHASEWN=CASHEW NUT;CHASEWNUT=CASHEW NUT;CHASWENUT=CASHEW NUT;EUCLYPTS=EUCALYPTUS;CTRONELA=CITRONELLA;SAPHIRE=SAPPHIRE;BERBEQUE=BARBEQUE;JLPENO=JALAPENO;GALZE=GLAZE;COCONT=COCONUT;EXOTC=EXOTIC;KRATON=KERATON;MAHGNY=MAHOGANY;MHGN=MAHOGANY;ILLUSSION=ILLUSION;PIATOS=PIATTOS;KMBING=KAMBING`;

/** Berlaku hanya untuk principal itu (dua huruf pertama kode barang); menang atas yang umum. */
const KHUSUS: Record<string, string> = {
    R1: "DETOL=DETTOL;VANSH=VANISH",
    "13": "EN=ENERGIZER;EV=EVEREADY;EVR=EVEREADY;ALK=ALKALINE;BATT=BATTERY;RCH=RECHARGEABLE;RECH=RECHARGEABLE",
    "18": "CHO=CHOCO;PREM=PREMIUM;CRIM=CREAM;TIRAMIZU=TIRAMISU",
    "19": "NTR=NATUR;EXT=EXTRACT;Z.OIL=ZAITUN OIL;W.GINSENG=WITH GINSENG;W.HABBATUSSAUDA=WITH HABBATUSSAUDA;W.HABBATUSAUDA=WITH HABBATUSSAUDA;W.ROSHIP=WITH ROSEHIP;W.ROSESHIP=WITH ROSEHIP;A.DANDRUFF=ANTI DANDRUFF;S.ALMOND=SWEET ALMOND;D.HYDRATION=DEEP HYDRATION;D.CLEANSING=DEEP CLEANSING;D.CLEANS=DEEP CLEANSING",
    "26": "A.PEDAS=AYAM PEDAS;A.PDS=AYAM PEDAS;GTEA=GREEN TEA;MTEA=MILK TEA;CHO=CHOCO;C.HAZELTEA=CHOCO HAZELTEA;L.SUGAR=LESS SUGAR;R.JSMIN=ROYAL JASMINE;T.TARIK=TEH TARIK;PRM=PROMO;AYMPDSLMAU=AYAM PEDAS LIMAU",
    "37": "PRTS=PURATOS;TEG=TEGRAL;CFIL=CREMFIL;CLS=CLASSIC;STN=SATIN;VVT=VELVET;BRW=BROWNIES;D.CHOCO=DARK CHOCO;DNUT=DONUT;CKMIX=CAKE MIX;CAKEMIX=CAKE MIX",
    "39": "KLT=KULIT;MWR=MAWAR;SRH=SIRIH;BT LX=BTL X;K.LANGSAT=KUNING LANGSAT;K.KERING=KULIT KERING;PTR=PUTERI;CRYSNT=CRYSANT;COL=COLOGNE;REF=REFILL;SOOTH=SOOTHING",
    "41": "CHO=CHOCO;P.NUT=PEANUT;CRCKRS=CRACKERS;SUPR=SUPER;PCK=PACK",
    "44": "S.KAMBING=SUSU KAMBING;S.KMBING=SUSU KAMBING;CKLT=COKLAT;S.SALT=SEA SALT;CIOCOLATO=CIOCCOLATO;KOR=KOREAN;NJ=NUTRIJELL;EKSTRACT=EKSTRAK",
    "76": "B.CRRNT=BLACKCURRANT;CHOC=CHOCOLATE",
    A1: "NUS=NUSANTARA;C.PANDAN=COCOPANDAN;KCP=KECAP;SAM=SAMBAL;TOM=TOMAT;TRSI=TERASI;TRASI=TERASI",
    C1: "CB=CUSSONS BABY;CBABY=CUSSONS BABY;EXT.FILL=EXTRA FILL;O.SOURCE=ORIGINAL SOURCE;TRI=TRIPACK;WPE=WIPES;INT.SOOTHING=INTENSIVE SOOTHING;THICKBLACK=THICK BLACK;CLGNE=COLOGNE;NOURSH=NOURISH;NORSH=NOURISH;ACTV=ACTIVE;MOSC=MOSCARE;MOISTUR=MOISTURE;UCRN=UNICORN;UNICRN=UNICORN",
    F2: "GOLD GOLD=GOLD;ANL=ANLENE;ANC=ANCHOR;ANM=ANMUM;BON=BONEETO;VAN=VANILA;ORIG=ORIGINAL",
    F4: "BCL=BODY CLEANSER;REF=REFILL;GRDN GLOW=GARDENIA GLOW;GRDN OF NA EEM=GARDEN OF NA EEM;GRDN=GARDENIA;ME NT=ME NOT;SHINSO=SHISO;REG=REGULER",
    G1: "REG=REGULER;J.ORANGE=JEJU ORANGE;S.MEDIUM=SLIDER MEDIUM;AER=AEROSOL;REF=REFILL;REFIL=REFILL;ELEC=ELECTRIC",
    K1: "H.B.WASH=HAIR BODY WASH;T.P&T.BRUSH=TOOTHPASTE & TOOTHBRUSH;C.AMERICA=CAPTAIN AMERICA;C- AMERICA=CAPTAIN AMERICA;G.FOUGERE=GREEN FOUGERE;F.FRESH=FRUITY FRESH;HC=HAIR COLOR;EXT DP=EXTRAIT DE PARFUM;COL=COLOGNE;C.GEL=COLOGNE GEL;N.SMOOTH=NATURAL SMOOTH;OVL=OVALE;M.WATER=MICELLAR WATER;RMNTC=ROMANTIC;PRINC=PRINCESS;REFF=REFILL;TEMPT=TEMPTATION;P BLOSSOM=PINK BLOSSOM;D PURPLE=DAZZLING PURPLE;S YELLOW=SPARKLING YELLOW;G FANTASY=GREEN FANTASY;COP GOLD=COPPER GOLD;FLO=FLORAL;OPT=OPTIMUS;H W=HAND WASH;BN CLEANSER=BOTTLE NIPPLE CLEANSER;ESK=ESKULIN;FAC LOTION=FACIAL LOTION;FAC MASK=FACE MASK;ABS=ABSOLUTE;PROTEC=PROTECT",
    K2: "EXT DP=EXTRAIT DE PARFUM", K3: "EXT DP=EXTRAIT DE PARFUM",
    M5: "ACT=ACTION;BLSTR=BLISTER;SPARKLING L=SPARKLING LEMON",
    M6: "STRAW=STRAWBERRY;ENERG=ENERGIZING;S.BUTTER=SHEA BUTTER",
    P2: "B.PARFUME=BRUME PARFUME;CSBNCA=CASABLANCA;BLAGIO=BELLAGIO;HM=HOMME;FM=FEMME;PMD=POMADE;P DEO=PERFUMED DEODORANT;DEO=DEODORANT;ANTI P=ANTI PERSPIRANT;EXDP=EXTRAIT DE PARFUM;EXCELO=EXCELLO;EXC=EXCELLENT;CLR=COLOR;WTR BAS=WATER BASED;N.SHIN=NATURAL SHINE;HLD=HOLD;J SARIES=JAPANESE SERIES;SR=SERIES;COL=COLOGNE;ROL=ROLL;GLAS=GLASS;VERT=VERTE;PRESTIG=PRESTIGE;AMBITIO=AMBITIOUS;EXT=EXTREME",
    P3: "REG=REGULER",
    U3: "DH=DAHLIA;SG=SEAGULL;AIR F=AIR FRESHENER;MTC=MATIC;AER=AEROSOL;GTG=GANTUNG;REF=REFILL;FRSHNR=FRESHENER;RD DIFSR=REED DIFFUSER;H.ARM=HERITAGE ARUM;H.SER KNCN=HERITAGE SERAI KENCANA;H.SWRN PDI=HERITAGE SWARNA PADI;HER=HERITAGE;CNDNA PAD=CENDANA PADMASANA;NAP=NAPTHALENE;N 5P=NAPTHALENE 5P;KPR=KAMPER;TLT=TOILET;LMR=LEMARI;RNGN=RUANGAN;GRDN=GARDEN;GRN=GREEN;CSE=CASE;COLR=COLOUR;PEMBRSH=PEMBERSIH;ANTM=AUTUMN;COF VNLA=COFFEE VANILLA;THE KERATON=TEH KERATON;JUMBO BAL=JUMBO BALL;MG FRESH=MOTH GUARD FRESH;MINIE=MINNIE;SEGULL=SEAGULL",
    V1: "ROL=ROLL",
};

const baca = (s: string) => s.split(/[;\n]/).map((x) => x.split("=") as [string, string]);
const siap = new Map<string, { re: RegExp; arti: Map<string, string> }>();
const kunci = (s: string) => s.replace(/[.\s]+/g, " ").trim();
function kamus(kode2: string) {
    const k = KHUSUS[kode2] ? kode2 : "", ada = siap.get(k);
    if (ada) return ada;
    const isi = [...baca(UMUM), ...(k ? baca(KHUSUS[k]) : [])], arti = new Map(isi.map(([a, b]) => [kunci(a), b]));
    // Frasa terpanjang didahulukan, supaya "GRDN OF NA EEM" tidak terbaca sebagai "GRDN".
    const pola = isi.map(([a]) => a).sort((a, b) => kunci(b).length - kunci(a).length).map((a) => a.replace(/\.\s*| /g, (x) => (x === " " ? "(?:\\.\\s*|\\s+)" : "\\.\\s*"))).join("|");
    const baru = { re: new RegExp(`(?<![A-Z0-9'>&-])(${pola})(\\.(?=\\s|$|&)|\\.|(?![A-Z0-9']))`, "g"), arti };
    siap.set(k, baru);
    return baru;
}

const rapi = (s: unknown) => String(s ?? "").toUpperCase().replace(/\s+/g, " ").trim();
/** Kata utuh menggantikan singkatan yang dikenal; kata lain tetap. Bagian sesudah tanda kutip (kode principal) tidak disentuh. */
export function perjelas(teks: string, kode2: string): string {
    const [depan, ...kode] = rapi(teks).split(/(?=")/), { re, arti } = kamus(kode2.toUpperCase());
    const sekali = (s: string) => s.replace(/(?<=[A-Z]{3})\s*&\s*(?=[A-Z])/g, " & ").replace(re, (_, a: string, titik: string, mulai: number, semua: string) => `${arti.get(kunci(a))}${titik && /[A-Z0-9]/.test(semua[mulai + a.length + 1] ?? "") ? " " : ""}`)
        .replace(/(?<=[A-Z]{3})\.(?=\s|$|[A-Z]{3})/g, " ");
    // Kata yang baru utuh bisa membentuk singkatan lain ("D. PURPL" lalu "D. PURPLE"), jadi diulang sampai tidak berubah.
    let utuh = depan;
    for (let i = 0, lama = ""; i < 5 && utuh !== lama; i++) { lama = utuh; utuh = rapi(sekali(utuh)); }
    return rapi([utuh, kode.join("")].join(" "));
}

/** Kata yang menentukan nomor kode. "+" ikut kata di depannya: PA+ dan PA+++ berbeda, sedangkan "WHITE + ALOE" dan "WHITE+ALOE" sama. */
export const kataNomor = (s: string) => rapi(s).replace(/\s*(\++)\s*/g, "$1 ").split(/[^A-Z0-9+]+/).filter(Boolean);
/** Angka, huruf tunggal, dan "+" di `dari` yang tidak ada di `di` (VITAMIN C dan E, 8H dan 10H, 1+ dan 3+). Huruf tunggal boleh awal kata di sana ("S. FLOWER"). */
export function tandaHilang(dari: string, di: string): string[] {
    const ada = kataNomor(di);
    return kataNomor(dari).filter((k) => /^[A-Z]$|[\d+]/.test(k) && !ada.includes(k) && !(/^[A-Z]$/.test(k) && ada.some((w) => w.length > 1 && w.startsWith(k))));
}

export const KEMASAN = "PCS|PC|BTL|BOTOL|PCH|POUCH|KLG|CAN|TUBE|BOX|SCH|SACHET|BAG|PACK|PAK|KRT|JRG|PUMP|ROLL|JAR|CUP|DOS|DUS|SET|LSN|PAX|TPL|TOPLES|REN|RCG|BKS|STP|TOP|BLR|BLISTER|PAIL|POT|BUNDLE|TRAY|INNER|TABLET|CTN";
/** "1.000ML" ditulis 1000ML dan "1.500KG" ditulis 1.5KG: titik ribuan hanya berlaku untuk satuan kecil dan jumlah kemasan. */
export const angkaRapi = (s: string) => s.replace(/(?<![\d.,])([1-9]\d{0,2})[.,](\d{3})(?=\s*(?:(?:ML|CC|GRAM|GR|G|S|PCS|PC|PLY|CM|W)(?![A-Z])|$))/gi, "$1$2").replace(/(?<![\d.,])(\d+)(?:[.,]0+|([.,]\d*[1-9])0+)(?=\s*(?:KG|LTR|LT|L)(?![A-Z]))/gi, "$1$2");
const SATUAN = "KG|GRAM|GR|G|ML|LTR|LT|L|CC|'S|S", ANGKA = "\\d+(?:[.,]\\d+)?", UKUR = `(?:${ANGKA}\\s*(?:${SATUAN})?\\s*[/+]\\s*)?${ANGKA}\\s*(?:${SATUAN})`;
const RE = {
    x: new RegExp(`(\\d\\s*(?:${SATUAN}|${KEMASAN}))\\s*X\\s*(?=\\d)|\\s+X(?=\\d+\\s*(?:${KEMASAN})(?![A-Z0-9]))`, "g"),
    /** "24 PCS X 100GR" dan "120X24GR SCH": isi per karton ditulis sebelum ukurannya. Bukan "3X10S X 48 PACK": di situ masih ada isi per karton sesudahnya. */
    isiDulu: new RegExp(`(?<![A-Z0-9./+]|\\sX\\s)(\\d+)\\s*(${KEMASAN})?\\s*X\\s*(${UKUR})(?![A-Z0-9])(?:\\s+(${KEMASAN})(?![A-Z0-9]))?(?!.*\\sX\\s*\\d)`),
    // Angka yang menempel pada huruf adalah kode barang ("F60G-BND", "AB12 L"), bukan ukuran.
    satuan: /(?<=\d)(?<![A-WYZ]\d+)(?:\s*(KG|GRAM|GR|G|ML|LTR|LT|L|CC)|'?(S))(?![A-Z0-9])/g, kemasan: new RegExp(`(?<=\\d)(?<![A-WYZ]\\d+)\\s*(${KEMASAN})(?![A-Z0-9])`, "g"),
};
const TULIS: Record<string, string> = { GRAM: "GR", G: "GR", LTR: "L", LT: "L" };
/** Nama yang sudah ada ditulis dengan aturan yang sama: kata utuh, ukuran sebelum isi per karton ("100GR X 24 PCS"), dan tidak ada angka yang menempel. Angka dan kodenya tidak pernah berubah. */
export function rapikanNama(nama: string, kode2: string): string {
    const [depan, ...kode] = perjelas(angkaRapi(rapi(nama)).replace(/^([A-Z])\s?>\s*/, "$1> "), kode2).split(/(?=")/);
    const urut = depan.replace(RE.x, (_, a?: string) => `${a ?? ""} X `).replace(RE.isiDulu, (semua, isi: string, k1: string | undefined, ukuran: string, k2: string | undefined) => (k1 && k2 ? semua : [ukuran, "X", isi, k1 ?? k2].filter(Boolean).join(" ")));
    return rapi([urut.replace(RE.satuan, (_, a?: string, s = "") => (a ? TULIS[a] ?? a : s)).replace(RE.kemasan, " $1"), kode.join("")].join(" "));
}
