import { normalizeLocale, LOCALES } from "@/features/language/language";
import { ODIA_BLOCKS } from "./blockTranslations";

const ODIA_LOCATIONS = Object.freeze({
  Odisha: "ଓଡ଼ିଶା",
  Angul: "ଅନୁଗୁଳ",
  Anugul: "ଅନୁଗୁଳ",
  Balangir: "ବଲାଙ୍ଗିର",
  Balasore: "ବାଲେଶ୍ୱର",
  Bargarh: "ବରଗଡ଼",
  Baudh: "ବୌଦ୍ଧ",
  Boudh: "ବୌଦ୍ଧ",
  Cuttack: "କଟକ",
  Deogarh: "ଦେବଗଡ଼",
  Dhenkanal: "ଢେଙ୍କାନାଳ",
  Gajapati: "ଗଜପତି",
  Ganjam: "ଗଞ୍ଜାମ",
  Jagatsinghpur: "ଜଗତସିଂହପୁର",
  Jajpur: "ଯାଜପୁର",
  Jharsuguda: "ଝାରସୁଗୁଡ଼ା",
  Kalahandi: "କଳାହାଣ୍ଡି",
  Kandhamal: "କନ୍ଧମାଳ",
  Phulbani: "ଫୁଲବାଣୀ",
  Kendrapara: "କେନ୍ଦ୍ରାପଡ଼ା",
  Kendujhar: "କେନ୍ଦୁଝର",
  Keonjhar: "କେନ୍ଦୁଝର",
  Khordha: "ଖୋର୍ଦ୍ଧା",
  Khurda: "ଖୋର୍ଦ୍ଧା",
  Koraput: "କୋରାପୁଟ",
  Malkangiri: "ମାଲକାନଗିରି",
  Mayurbhanj: "ମୟୂରଭଞ୍ଜ",
  Nabarangpur: "ନବରଙ୍ଗପୁର",
  Nayagarh: "ନୟାଗଡ଼",
  Nuapada: "ନୂଆପଡ଼ା",
  Puri: "ପୁରୀ",
  Rayagada: "ରାୟଗଡ଼ା",
  Sambalpur: "ସମ୍ବଲପୁର",
  Subarnapur: "ସୁବର୍ଣ୍ଣପୁର",
  Sonepur: "ସୋନପୁର",
  Sundargarh: "ସୁନ୍ଦରଗଡ଼",
  Satyabadi: "ସତ୍ୟବାଦୀ",
  Pipili: "ପିପିଲି",
  Junagarh: "ଜୁନାଗଡ଼",
  Balisankara: "ବାଲିଶଙ୍କରା",
  Bhawanipatna: "ଭବାନୀପାଟଣା",
  Astaranga: "ଅସ୍ତରଙ୍ଗ",
  Amantapur: "ଅମାନ୍ତପୁର",
  Badakachhar: "ବଡ଼କଛାର",
});

const ODIA_CROPS = Object.freeze({
  kala_jeera: "କଳା ଜିରା ଧାନ (କଳା ଚାଉଳ)",
  "Kala Jeera": "କଳା ଜିରା ଧାନ",
  "Kala Jeera (Black Rice)": "କଳା ଜିରା ଧାନ (କଳା ଚାଉଳ)",
  coconut: "ନଡ଼ିଆ",
  Coconut: "ନଡ଼ିଆ",
  mango: "ଆମ୍ବ",
  Mango: "ଆମ୍ବ",
});

const ODIA_DISPLAY_LOCATIONS = Object.freeze({ ...ODIA_LOCATIONS, ...ODIA_BLOCKS });

function lookup(map, value) {
  const raw = String(value ?? "").trim();
  if (!raw) return value;
  return map[raw] || map[Object.keys(map).find((key) => key.toLowerCase() === raw.toLowerCase())] || value;
}

export function displayLocation(value, locale) {
  return normalizeLocale(locale) === LOCALES.OR ? lookup(ODIA_DISPLAY_LOCATIONS, value) : value;
}

export function displayCrop(value, locale) {
  if (value && typeof value === "object") {
    if (normalizeLocale(locale) === LOCALES.OR && (value.crop_name_or || value.display_name_or)) {
      return value.crop_name_or || value.display_name_or;
    }
    value = value.crop_name || value.display_name || value.crop_code;
  }
  return normalizeLocale(locale) === LOCALES.OR ? lookup(ODIA_CROPS, value) : value;
}

export function displayLocationOption(item, kind, locale) {
  if (normalizeLocale(locale) === LOCALES.OR) {
    const translated = kind === "state"
      ? item?.state_name_or
      : kind === "district"
        ? item?.district_name_or
        : item?.block_name_or;
    if (translated) return translated;
  }
  const value = kind === "state"
    ? item?.state_name || item?.name || item
    : kind === "district"
      ? item?.district_name || item?.name || item
      : item?.block_name || item?.name || item;
  return displayLocation(value, locale);
}

