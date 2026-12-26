// Jouer sur un téléphone, dans le navigateur : inclinaison, affichage en paysage, écran qui reste allumé.
// Sur PC et sur la tablette (qui a sa passerelle), ce fichier ne change rien.
const Telephone = (() => {
  const G = 9.81;
  const PENTE_MAX = 0.5;                 // comme au doigt : au plus ~30° d'inclinaison utile
  const MARGE_COTE = 88;                 // pixels gardés de chaque côté du plateau pour les boutons

  // Gravité vue de l'écran (x droite, y bas, z vers le fond, en m/s²), à partir des angles donnés par le
  // navigateur et de la rotation de l'affichage (0, 90, 180 ou 270°).
  function graviteEcran(beta, gamma, angle) {
    const b = beta * Math.PI / 180, g = gamma * Math.PI / 180;
    const x = G * Math.cos(b) * Math.sin(g), y = G * Math.sin(b);     // téléphone tenu droit
    const z = G * Math.cos(b) * Math.cos(g);
    switch (((angle % 360) + 360) % 360) {
      case 90: return { x: y, y: -x, z };
      case 180: return { x: -x, y: -y, z };
      case 270: return { x: -y, y: x, z };
      default: return { x, y, z };
    }
  }

  // Pente par rapport à la position de repos : on fait tourner l'ensemble pour que « repos » soit à plat.
  // Une simple soustraction rendrait la bille paresseuse d'un côté dès que le téléphone est tenu incliné.
  function pente(v, repos) {
    const produit = (v.x * repos.x + v.y * repos.y + v.z * repos.z) / G;
    const k = (v.z + produit) / Math.max(0.05 * G, G + repos.z);
    return { x: v.x - repos.x * k, y: v.y - repos.y * k };
  }

  // Écran tenu à l'envers : son bord haut est nettement plus bas que son bord bas (à plat, on ne peut pas savoir).
  // Quand l'écran regarde vers le sol (on joue allongé), on ne conclut rien.
  const aLEnvers = v => v.z > 0 && v.y < -1.2;     // environ 7°

  // Étalonnage : deux gestes suffisent pour savoir quel axe du capteur est quel côté de l'écran.
  // « droite » et « bas » sont les pentes mesurées ; on garde l'axe dominant et son signe.
  function deduireAxes(droite, bas) {
    const croise = Math.abs(droite.y) > Math.abs(droite.x);
    if (croise !== Math.abs(bas.x) > Math.abs(bas.y)) return null;          // deux fois le même geste
    return croise ? { croise, x: Math.sign(droite.y), y: Math.sign(bas.x) } : { croise, x: Math.sign(droite.x), y: Math.sign(bas.y) };
  }
  const appliquerAxes = (v, a) => a.croise ? { x: a.x * v.y, y: a.y * v.x, z: v.z } : { x: a.x * v.x, y: a.y * v.y, z: v.z };

  const dansNavigateur = typeof window !== "undefined" && typeof document !== "undefined";
  const passerelle = dansNavigateur && !!window.webkit?.messageHandlers?.marblemaze;
  // Écran tactile dont le petit côté fait moins de 520 pixels : un téléphone, pas une tablette.
  const actif = dansNavigateur && !passerelle && matchMedia("(pointer: coarse)").matches
    && Math.min(screen.width, screen.height) < 520;

  const CLE = "marblemaze.commande", CLE_ETALON = "marblemaze.etalonnage";     // commande : « inclinaison » ou « doigt »
  const AXES_NORMAUX = { croise: false, x: 1, y: 1 }, SENSIBILITES = { faible: 0.7, normale: 1, forte: 1.5 };
  let axes = AXES_NORMAUX, sensibilite = "normale", etalonne = false;
  let commande = "inclinaison", etat = null, repos = null, ecoute = false, angleVu = null;
  let malgrePortrait = false, veille = null;
  let derniers = null, departVisible = false, attente = null, debutDepart = 0, etape = null;
  if (actif) try {
    commande = localStorage.getItem(CLE) || commande;
    const e = JSON.parse(localStorage.getItem(CLE_ETALON));
    if (e?.axes && SENSIBILITES[e.sensibilite]) { axes = e.axes; sensibilite = e.sensibilite; etalonne = true; }
  } catch { /* sans mémoire */ }

  const angleEcran = () => screen.orientation?.angle ?? window.orientation ?? 0;
  const borner = v => Math.max(-G * PENTE_MAX, Math.min(G * PENTE_MAX, v));

  const gravite = d => appliquerAxes(graviteEcran(d.beta, d.gamma, d.angle), axes);

  // La position dans laquelle le téléphone est tenu devient « à plat » : on peut jouer assis ou allongé.
  function recentrer() {
    if (!actif) return;
    repos = derniers && derniers.angle === angleEcran() ? gravite(derniers) : null;     // sinon, à la prochaine mesure
    if (etat?.source === "telephone") { etat.gx = 0; etat.gy = 0; }
  }

  function recevoir(e) {
    if (commande !== "inclinaison" || e.beta === null || e.gamma === null) return;
    const angle = angleEcran();
    derniers = { beta: e.beta, gamma: e.gamma, angle };
    if (angle !== angleVu) { angleVu = angle; recentrer(); }
    if (departVisible) verifierSens();
    const v = gravite(derniers);
    repos ??= v;
    const p = pente(v, repos), force = SENSIBILITES[sensibilite];
    etat.source = "telephone";
    etat.gx = borner(p.x * force);
    etat.gy = borner(p.y * force);
    if (etape) suivreEtalonnage(p);
  }

  // À appeler pendant un appui : l'iPhone demande l'autorisation, et le plein écran l'exige aussi.
  async function commencer() {
    if (!actif) return;
    const racine = document.documentElement;
    if (!document.fullscreenElement && racine.requestFullscreen)
      racine.requestFullscreen({ navigationUI: "hide" }).then(() => screen.orientation?.lock?.("landscape")).catch(() => { /* non permis : on joue sans */ });
    garderAllume();
    if (commande === "inclinaison" && !ecoute && typeof DeviceOrientationEvent !== "undefined") {
      try {
        const accord = DeviceOrientationEvent.requestPermission ? await DeviceOrientationEvent.requestPermission() : "granted";
        if (accord === "granted" && !ecoute) { ecoute = true; addEventListener("deviceorientation", recevoir); }
      } catch { /* refusé : le doigt reste utilisable */ }
    }
    recentrer();
  }

  // Écran de départ : des flèches montrent où doit être le haut, et la partie attend que ce soit le cas.
  function montrerDepart() {
    if (!actif || commande !== "inclinaison") return;
    if (!etalonne) { etalonner(); return; }
    departVisible = true; debutDepart = performance.now();
    document.getElementById("depart").hidden = false;
    verifierSens();
    clearTimeout(attente);
    attente = setTimeout(verifierSens, 2000);          // toujours aucun capteur : on propose le doigt
  }
  function verifierSens() {
    if (!departVisible) return;
    const page = document.getElementById("depart"), message = document.getElementById("messageDepart"), bouton = document.getElementById("partir");
    const muet = !derniers && performance.now() - debutDepart > 1900;
    const envers = !!derniers && aLEnvers(gravite(derniers));
    page.classList.toggle("envers", envers);
    message.textContent = envers ? "Téléphone à l'envers : le retourner, flèches vers le haut"
      : muet ? "Inclinaison indisponible : la bille se dirige en glissant le doigt" : "Tenir le téléphone ainsi, flèches vers le haut";
    bouton.disabled = envers || (!derniers && !muet);
    document.getElementById("dejaEnHaut").hidden = !envers;
  }
  function partir() {
    departVisible = false; clearTimeout(attente);
    document.getElementById("depart").hidden = true;
    recentrer();
  }

  // ---------- Écran d'étalonnage ----------
  // repos → droite → bas → essai (la bille suit la pente dans un cercle ; les quatre côtés s'allument)
  const CONSIGNES = {
    repos: ["Tenir le téléphone comme pour jouer, flèches vers le haut", "Sans bouger, appuyer sur « Suite »"],
    droite: ["Pencher vers la DROITE ➡", "Baisser le côté droit de l'écran"],
    bas: ["Pencher vers le BAS ⬇", "Baisser le bord bas de l'écran, vers soi"],
    essai: ["Essai : faire rouler la bille vers les quatre côtés", "Chaque côté atteint devient vert"],
  };
  const SEUIL = 9.81 * Math.sin(12 * Math.PI / 180), TENUE = 350;     // pencher d'au moins 12°, pendant 0,35 s
  let mesures = {}, tenuDepuis = null, angleEtalon = null, relacher = false, touches = new Set();
  const el = id => document.getElementById(id);

  function etalonner() {
    if (!actif) return;
    departVisible = false; el("depart").hidden = true;
    axes = AXES_NORMAUX; mesures = {};
    el("etalonnage").hidden = false;
    passerA("repos");
    setTimeout(() => { if (etape === "repos" && !derniers) { el("consigne").textContent = "Inclinaison indisponible sur ce téléphone"; el("detail").textContent = "La bille se dirige en glissant le doigt"; } }, 2000);
  }
  function passerA(suivante, message) {
    etape = suivante; tenuDepuis = null; relacher = suivante === "bas"; angleEtalon = angleEcran();
    el("consigne").textContent = CONSIGNES[etape][0]; el("detail").textContent = message ?? CONSIGNES[etape][1];
    el("suite").hidden = etape === "droite" || etape === "bas";
    el("suite").textContent = etape === "essai" ? "Terminer" : "Suite";
    el("sensibilite").hidden = el("refaire").hidden = etape !== "essai";
    el("cercle").dataset.etape = etape;
    if (etape === "essai") { touches = new Set(); for (const c of ["haut", "bas", "gauche", "droite"]) el("cote-" + c).classList.remove("ok"); }
    placerTemoin({ x: 0, y: 0 });
  }
  function placerTemoin(p) {
    const n = Math.hypot(p.x, p.y), max = G * PENTE_MAX, k = n > max ? max / n : 1;
    el("temoin").style.transform = `translate(${(p.x * k / max * 48).toFixed(1)}px, ${(p.y * k / max * 48).toFixed(1)}px)`;
  }
  function suivreEtalonnage(p) {
    if (etape !== "repos" && etape !== "essai" && angleEcran() !== angleEtalon) {     // l'écran a pivoté pendant la mesure
      mesures = {}; axes = AXES_NORMAUX; passerA("repos", "L'écran a tourné : pencher un peu moins. Appuyer sur « Suite »"); return;
    }
    if (etape === "essai") {
      placerTemoin({ x: etat.gx, y: etat.gy });
      if (etat.gx > SEUIL) touches.add("droite"); if (etat.gx < -SEUIL) touches.add("gauche");
      if (etat.gy > SEUIL) touches.add("bas"); if (etat.gy < -SEUIL) touches.add("haut");
      for (const c of touches) el("cote-" + c).classList.add("ok");
      return;
    }
    if (etape !== "droite" && etape !== "bas") return;
    const n = Math.hypot(p.x, p.y);
    if (relacher) { if (n < SEUIL * 0.6) relacher = false; el("detail").textContent = relacher ? "D'abord, revenir à la position de départ" : CONSIGNES.bas[1]; return; }
    // Un geste franc : un axe domine nettement l'autre.
    if (n < SEUIL || Math.min(Math.abs(p.x), Math.abs(p.y)) > 0.6 * Math.max(Math.abs(p.x), Math.abs(p.y))) { tenuDepuis = null; return; }
    const t = performance.now(); tenuDepuis ??= t;
    if (t - tenuDepuis < TENUE) return;
    mesures[etape] = { x: p.x, y: p.y };
    navigator.vibrate?.(40);
    if (etape === "droite") { passerA("bas"); return; }
    const trouves = deduireAxes(mesures.droite, mesures.bas);
    if (!trouves) { mesures = {}; passerA("repos", "Deux fois le même geste : recommencer. Appuyer sur « Suite »"); return; }
    const plat = repos; axes = trouves; repos = appliquerAxes(plat, axes);
    passerA("essai");
  }
  function suiteEtalonnage() {
    if (etape === "repos") {
      if (!derniers) { fermerEtalonnage(); return; }            // pas de capteur : on joue au doigt
      recentrer(); passerA("droite"); return;
    }
    etalonne = true;
    try { localStorage.setItem(CLE_ETALON, JSON.stringify({ axes, sensibilite })); } catch { /* sans mémoire */ }
    fermerEtalonnage();
    recentrer();                                   // la partie commence dans la position tenue à cet instant
  }
  function fermerEtalonnage() { etape = null; el("etalonnage").hidden = true; }
  function changerSensibilite() {
    const noms = Object.keys(SENSIBILITES);
    sensibilite = noms[(noms.indexOf(sensibilite) + 1) % noms.length];
    afficherSensibilite();
  }
  const afficherSensibilite = () => { el("sensibilite").textContent = `Sensibilité : ${sensibilite}`; };

  // On joue sans toucher l'écran : sans cela, il s'éteindrait en pleine partie.
  async function garderAllume() {
    if (veille || !navigator.wakeLock) return;
    try { veille = await navigator.wakeLock.request("screen"); veille.addEventListener("release", () => { veille = null; }); }
    catch { veille = null; }
  }

  function changerCommande(nouvelle) {
    commande = nouvelle;
    try { localStorage.setItem(CLE, commande); } catch { /* sans mémoire */ }
    etat.source = "doigt"; etat.gx = 0; etat.gy = 0;
    if (commande === "inclinaison") commencer();
  }

  const enPortrait = () => actif && innerHeight > innerWidth;
  // Partie suspendue tant que l'écran demande de tourner le téléphone.
  const enPause = () => departVisible || etape !== null || (enPortrait() && !malgrePortrait && !document.body.classList.contains("au-menu"));

  function demarrer(inclinaison) {
    if (!actif) return;
    etat = inclinaison;
    document.body.classList.add("telephone");
    const boutonCommande = document.getElementById("commande"), boutonRecentrer = document.getElementById("recentrer");
    const afficher = () => {
      boutonCommande.textContent = commande === "inclinaison" ? "📱 Commande : inclinaison" : "👆 Commande : doigt";
      boutonRecentrer.hidden = commande !== "inclinaison";
      document.getElementById("etalonner").hidden = commande !== "inclinaison";
    };
    boutonCommande.hidden = false;
    boutonCommande.addEventListener("click", () => { changerCommande(commande === "inclinaison" ? "doigt" : "inclinaison"); afficher(); });
    boutonRecentrer.addEventListener("click", commencer);
    document.getElementById("continuerPortrait").addEventListener("click", () => { malgrePortrait = true; document.body.classList.add("portrait-accepte"); commencer(); });
    document.getElementById("partir").addEventListener("click", partir);
    document.getElementById("dejaEnHaut").addEventListener("click", etalonner);
    const boutonEtalonner = document.getElementById("etalonner");
    boutonEtalonner.addEventListener("click", async () => { await commencer(); etalonner(); });
    document.getElementById("suite").addEventListener("click", suiteEtalonnage);
    document.getElementById("refaire").addEventListener("click", etalonner);
    document.getElementById("sensibilite").addEventListener("click", changerSensibilite);
    afficherSensibilite();
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { garderAllume(); recentrer(); } });
    afficher();
  }

  // Place laissée autour du plateau : sur les côtés en paysage, en haut et en bas en portrait.
  function marges(tutoriel) {
    if (!actif) return null;
    return enPortrait() ? { cote: 0, bas: 0 } : { cote: MARGE_COTE, bas: tutoriel ? 34 : 0 };
  }
  const conseilDepart = () => !actif ? null : commande === "inclinaison" && ecoute
    ? "Incliner le téléphone : la bille roule du côté où ça descend" : "Glisser le doigt : la bille roule dans ce sens";

  return { actif, graviteEcran, pente, aLEnvers, deduireAxes, appliquerAxes, demarrer, commencer, montrerDepart, recentrer, enPause, marges, conseilDepart };
})();

if (typeof module !== "undefined") module.exports = { Telephone };
