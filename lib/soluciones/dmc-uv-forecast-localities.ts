// Localities of the official DMC clear-sky UV forecast (pronradUV.js). Names follow the DMC map
// (renderClimatologiaRadUv.js, nombresUV). The DMC file carries no coordinates, so they are curated here:
// - "aerodrome": the DMC names an aerodrome ("AD. …"); coordinates of that aerodrome from the public
//   OurAirports dataset, cross-checked by OACI code. Exceptions noted inline.
// - "locality": a town, site or station; approximate town/site coordinates (about ±3 km), not an aerodrome.
// Time zones: Aysén keeps permanent UTC-3 (America/Coyhaique, tzdata 2025b); Magallanes and Chilean
// Antarctica America/Punta_Arenas; Rapa Nui Pacific/Easter; El Chaltén (Argentina) UTC-3.
export type DmcForecastZone = "America/Santiago" | "America/Coyhaique" | "America/Punta_Arenas" | "Pacific/Easter" | "America/Argentina/Rio_Gallegos";
export type DmcForecastLocality = {
  code: string; name: string; latitude: number; longitude: number; zone: DmcForecastZone; kind: "aerodrome" | "locality";
};

type Row = [code: string, name: string, latitude: number, longitude: number, kind: "a" | "l", zone?: DmcForecastZone];
const rows: Row[] = [
  ["PUTRE", "Putre", -18.197, -69.559, "l"],
  ["PARINA", "Parinacota", -18.203, -69.268, "l"],
  ["ARICA", "Arica", -18.478, -70.312, "l"],
  ["CODPA", "Codpa", -18.831, -69.744, "l"],
  ["CAMARO", "Caleta Camarones", -19.188, -70.268, "l"],
  ["CAMINA", "Camiña", -19.312, -69.426, "l"],
  ["COLCHA", "Colchane", -19.276, -68.638, "l"],
  ["HUARA", "Huara", -19.996, -69.771, "l"],
  ["IQUIQU", "Iquique", -20.214, -70.152, "l"],
  ["PALMON", "Pozo Almonte", -20.256, -69.786, "l"],
  ["PICA", "Pica", -20.491, -69.329, "l"],
  ["SCDA", "Aeródromo Diego Aracena (Iquique)", -20.5363, -70.1814, "a"],
  ["OLLAGU", "Ollagüe", -21.224, -68.253, "l"],
  ["QUILLA", "Quillagua", -21.655, -69.542, "l"],
  ["MAELEN", "María Elena", -22.346, -69.664, "l"],
  ["SCCF", "Aeródromo El Loa (Calama)", -22.4982, -68.9036, "a"],
  ["SNPEDR", "San Pedro de Atacama", -22.911, -68.200, "l"],
  ["MEJILL", "Mejillones", -23.100, -70.450, "l"],
  ["SCFA", "Aeródromo Cerro Moreno (Antofagasta)", -23.4453, -70.4452, "a"],
  ["ANTOFA", "Antofagasta", -23.650, -70.400, "l"],
  ["ABLANC", "Aguas Blancas", -24.180, -69.850, "l"],
  ["TALTAL", "Taltal", -25.405, -70.485, "l"],
  ["SCES", "Aeródromo Ricardo García Posada (El Salvador)", -26.3111, -69.7652, "a"],
  ["SCIP", "Aeródromo Mataveri (Rapa Nui)", -27.1654, -109.4210, "a", "Pacific/Easter"],
  ["SCAT", "Aeródromo Desierto de Atacama", -27.2612, -70.7792, "a"],
  ["MARTEL", "Proyecto Marte Lobo", -27.130, -69.080, "l"],
  ["COPIAP", "Copiapó", -27.366, -70.332, "l"],
  ["SCLL", "Aeródromo Vallenar", -28.5964, -70.7560, "a"],
  ["SCSE", "Aeródromo La Florida (La Serena)", -29.9162, -71.1995, "a"],
  ["PISCO", "Pisco Elqui", -30.124, -70.494, "l"],
  ["OVALLE", "Ovalle", -30.601, -71.199, "l"],
  ["MPATRI", "Monte Patria", -30.692, -70.957, "l"],
  ["SALAMA", "Salamanca", -31.775, -70.965, "l"],
  ["SCVM", "Aeródromo Viña del Mar", -32.9496, -71.4786, "a"],
  ["ANDES", "Los Andes", -32.834, -70.598, "l"],
  ["SCRD", "Aeródromo Rodelillo (Valparaíso)", -33.0681, -71.5575, "a"],
  ["VALLE", "Valle Nevado", -33.357, -70.249, "l"],
  ["QUINTA", "Santiago (Quinta Normal)", -33.445, -70.683, "l"],
  ["SCIR", "Aeródromo Robinson Crusoe", -33.6650, -78.9297, "a"],
  ["MELIPI", "Melipilla", -33.689, -71.215, "l"],
  ["SCSN", "Aeródromo Santo Domingo", -33.6564, -71.6144, "a"],
  ["SCRG", "Aeródromo La Independencia (Rancagua)", -34.1737, -70.7757, "a"],
  ["PICHIL", "Pichilemu", -34.387, -72.004, "l"],
  ["SCIC", "Aeródromo General Freire (Curicó)", -34.9667, -71.2164, "a"],
  ["TALCA", "Talca", -35.426, -71.666, "l"],
  ["SCCH", "Aeródromo Bernardo O'Higgins (Chillán)", -36.5825, -72.0314, "a"],
  ["SCIE", "Aeródromo Carriel Sur (Concepción)", -36.7724, -73.0628, "a"],
  ["TERMAS", "Termas de Chillán", -36.903, -71.409, "l"],
  ["SCGE", "Aeródromo María Dolores (Los Ángeles)", -37.4017, -72.4254, "a"],
  ["ANGELE", "Los Ángeles", -37.469, -72.354, "l"],
  ["SAUCES", "Los Sauces", -37.975, -72.829, "l"],
  ["GALVAR", "Galvarino", -38.408, -72.780, "l"],
  ["IMPERI", "Nueva Imperial", -38.744, -72.951, "l"],
  ["SCVD", "Aeródromo Pichoy (Valdivia)", -39.6500, -73.0861, "a"],
  ["CECS", "Valdivia (CECS)", -39.814, -73.244, "l"],
  ["SCJO", "Aeródromo Cañal Bajo (Osorno)", -40.6112, -73.0610, "a"],
  ["SCTE", "Aeródromo El Tepual (Puerto Montt)", -41.4431, -73.0941, "a"],
  ["SCPQ", "Aeródromo Mocopulli (Castro)", -42.3404, -73.7157, "a"],
  // DMC "AD. Sta. Bárbara - Chaitén": Nuevo Chaitén aerodrome (OurAirports SCTN), built at Santa Bárbara.
  ["SCNC", "Aeródromo Santa Bárbara (Chaitén)", -42.7819, -72.8350, "a"],
  ["SCON", "Aeródromo Quellón", -43.1367, -73.6350, "a"],
  ["SCFT", "Aeródromo Futaleufú", -43.1889, -71.8508, "a"],
  ["SCAP", "Aeródromo Alto Palena", -43.6115, -71.8055, "a"],
  ["SCMK", "Aeródromo Melinka", -43.8950, -73.7389, "a", "America/Coyhaique"],
  ["SCAS", "Aeródromo Cabo Juan Román (Puerto Aysén)", -45.3992, -72.6703, "a", "America/Coyhaique"],
  ["SCCY", "Aeródromo Teniente Vidal (Coyhaique)", -45.5942, -72.1061, "a", "America/Coyhaique"],
  ["SCBA", "Aeródromo Balmaceda", -45.9160, -71.6895, "a", "America/Coyhaique"],
  ["SCCC", "Aeródromo Chile Chico", -46.5831, -71.6863, "a", "America/Coyhaique"],
  ["SCHR", "Aeródromo Cochrane", -47.2436, -72.5882, "a", "America/Coyhaique"],
  ["CHALTN", "El Chaltén (Argentina)", -49.331, -72.886, "l", "America/Argentina/Rio_Gallegos"],
  ["SCNT", "Aeródromo Teniente Julio Gallardo (Puerto Natales)", -51.6707, -72.5291, "a", "America/Punta_Arenas"],
  ["SCCI", "Aeródromo Carlos Ibáñez del Campo (Punta Arenas)", -53.0026, -70.8546, "a", "America/Punta_Arenas"],
  ["SCFM", "Aeródromo Capitán Fuentes Martínez (Porvenir)", -53.2537, -70.3192, "a", "America/Punta_Arenas"],
  ["SCGZ", "Aeródromo Guardiamarina Zañartu (Puerto Williams)", -54.9311, -67.6263, "a", "America/Punta_Arenas"],
  // DMC "CMA Edo. Frei": Frei base meteorological centre, next to Teniente Marsh aerodrome (OurAirports SCRM).
  ["SCEF", "Base Presidente Eduardo Frei (Antártica)", -62.1910, -58.9867, "a", "America/Punta_Arenas"],
];

export const dmcForecastLocalities: DmcForecastLocality[] = rows.map(([code, name, latitude, longitude, kind, zone]) =>
  ({ code, name, latitude, longitude, kind: kind === "a" ? "aerodrome" : "locality", zone: zone ?? "America/Santiago" }));

const byCode = new Map(dmcForecastLocalities.map(locality => [locality.code, locality]));
export const dmcForecastLocality = (code: string | undefined) => code ? byCode.get(code) : undefined;
