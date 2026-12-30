// Sólo ilustraciones públicas del sistema. Nunca publicar UUID, rutas de mundo ni retratos privados.
export function skillArtMarkup(item) {
  const path = item?.img;
  if (item?.type !== "competencia" || typeof path !== "string" ||
      !/^systems\/mtrol\/assets\/skills\/banners\/[\p{L}\p{N}_ -]+\.(?:png|webp|gif|jpe?g)$/iu.test(path)) return "";
  return `<img class="mt01-skill-image" src="${path}" alt="" width="112" height="112">`;
}
