// Jouer sur un téléphone, dans le navigateur : accéléromètre, affichage en paysage, écran qui reste allumé.
// Sur PC et sur la tablette (qui a sa passerelle), ce fichier ne change que le numéro de version affiché.
const Telephone = (() => {
  const VERSION = "0.25.0";              // à changer en même temps que celle d'index.html
  const G = 9.81;
  const LISSAGE = 0.05;                  // secondes : efface les tremblements de la main sans retard sensible
  const MARGE_COTE = 88;                 // pixels gardés de chaque côté du plateau pour les boutons

  // Gravité dans le repère du téléphone tenu droit (x droite, y bas, z vers le fond, en m/s²).
  // L'accéléromètre au repos mesure l'opposé de la gravité ; « signe » vaut -1 sur iPhone, qui fait l'inverse.
  const depuisAccelerometre = (a, signe) => ({ x: -a.x * signe, y: a.y * signe, z: a.z * signe });
  // Secours, si le téléphone ne donne pas l'accéléromètre : les angles calculés par le navigateur.
  function depuisAngles(beta, gamma) {
    const b = beta * Math.PI / 180, g = gamma * Math.PI / 180;
    return { x: G * Math.cos(b) * Math.sin(g), y: G * Math.sin(b), z: G * Math.cos(b) * Math.cos(g) };
  }
  // La même, vue de l'écran, selon la rotation de l'affichage (0, 90, 180 ou 270°).
  function tourner({ x, y, z }, angle) {
    switch (((angle % 360) + 360) % 360) {
      case 90: return { x: y, y: -x, z };
      case 180: return { x: -x, y: -y, z };
      case 270: return { x: -y, y: x, z };
      default: return { x, y, z };
    }
  }
  // Écran tenu à l'envers : son bord haut est nettement plus bas que son bord bas (à plat, on ne peut pas savoir).
  // Quand l'écran regarde vers le sol (on joue allongé), on ne conclut rien.
  const aLEnvers = v => v.z > 0 && v.y < -1.2;     // environ 7°

  const dansNavigateur = typeof window !== "undefined" && typeof document !== "undefined";
  const passerelle = dansNavigateur && !!window.webkit?.messageHandlers?.marblemaze;
  // Écran tactile dont le petit côté fait moins de 520 pixels : un téléphone, pas une tablette.
  const actif = dansNavigateur && !passerelle && matchMedia("(pointer: coarse)").matches
    && Math.min(screen.width, screen.height) < 520;
  // Tous les navigateurs de l'iPhone viennent d'Apple. (Ne pas se fier à requestPermission : Chrome l'a aussi.)
  const signe = dansNavigateur && /Apple/.test(navigator.vendor) ? -1 : 1;

  let etat = null, ecoute = false, lisse = null, instant = null, gravite = null;
  let departVisible = false, debutDepart = 0, minuterie = null, malgrePortrait = false, veille = null;
  const el = id => document.getElementById(id);
  const angleEcran = () => screen.orientation?.angle ?? window.orientation ?? 0;

  function recevoirAcceleration(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null || a.y === null || a.z === null) return;
    const t = performance.now(), part = lisse ? 1 - Math.exp(-(t - instant) / 1000 / LISSAGE) : 1;
    if (!lisse) lisse = { x: a.x, y: a.y, z: a.z };
    else for (const c of ["x", "y", "z"]) lisse[c] += (a[c] - lisse[c]) * part;
    instant = t;
    recevoir(depuisAccelerometre(lisse, signe), "accéléromètre");
  }
  function recevoirAngles(e) {
    if (lisse || e.beta === null || e.gamma === null) return;
    recevoir(depuisAngles(e.beta, e.gamma), "angles");
  }
  // Comme sur la tablette : téléphone à plat, la bille ne bouge pas ; elle roule du côté où ça descend.
  function recevoir(mesure, capteur) {
    const angle = angleEcran();
    gravite = tourner(mesure, angle);
    etat.source = "telephone"; etat.orientation = `${angle}° ${capteur}`;
    etat.gx = gravite.x; etat.gy = gravite.y;
    if (departVisible) verifierSens();
  }

  // À appeler pendant un appui : l'iPhone demande l'autorisation, et le plein écran l'exige aussi.
  async function commencer() {
    if (!actif) return;
    const racine = document.documentElement;
    if (!document.fullscreenElement && racine.requestFullscreen)
      racine.requestFullscreen({ navigationUI: "hide" }).then(() => screen.orientation?.lock?.("landscape")).catch(() => { /* non permis : on joue sans */ });
    garderAllume();
    if (ecoute) return;
    try {
      let accord = "granted";
      for (const capteur of [window.DeviceMotionEvent, window.DeviceOrientationEvent])
        if (capteur?.requestPermission) accord = await capteur.requestPermission();
      if (accord !== "granted" || ecoute) return;
      ecoute = true;
      addEventListener("devicemotion", recevoirAcceleration);
      addEventListener("deviceorientation", recevoirAngles);
    } catch { /* refusé : on glisse le doigt */ }
  }

  // Écran de départ : des flèches montrent où doit être le haut, et la partie attend que ce soit le cas.
  function montrerDepart() {
    if (!actif) return;
    departVisible = true; debutDepart = performance.now();
    el("depart").hidden = false;
    clearInterval(minuterie);
    minuterie = setInterval(verifierSens, 500);
    verifierSens();
  }
  function verifierSens() {
    const attente = performance.now() - debutDepart, muet = !gravite && attente > 2000;
    const envers = !!gravite && aLEnvers(gravite);
    el("depart").classList.toggle("envers", envers);
    el("messageDepart").textContent = envers ? "Téléphone à l'envers : le retourner, flèches vers le haut"
      : muet ? "Inclinaison indisponible : glisser le doigt pour faire rouler la bille" : "Tenir le téléphone à plat, flèches vers le haut";
    el("partir").disabled = (envers && attente < 6000) || (!gravite && !muet);     // après 6 s, on ne bloque plus
  }
  function partir() {
    departVisible = false; clearInterval(minuterie);
    el("depart").hidden = true;
  }

  // On joue sans toucher l'écran : sans cela, il s'éteindrait en pleine partie.
  async function garderAllume() {
    if (veille || !navigator.wakeLock) return;
    try { veille = await navigator.wakeLock.request("screen"); veille.addEventListener("release", () => { veille = null; }); }
    catch { veille = null; }
  }

  const enPortrait = () => actif && innerHeight > innerWidth;
  // Partie suspendue sur l'écran de départ, et tant que l'écran demande de tourner le téléphone.
  const enPause = () => departVisible || (enPortrait() && !malgrePortrait && !document.body.classList.contains("au-menu"));

  // Numéro de version dans le menu. Le navigateur garde parfois d'anciens fichiers : on le signale.
  function afficherVersion() {
    const page = el("version");
    if (!page) return;
    if (page.dataset.version !== VERSION) page.textContent = `Fichiers mélangés (${page.dataset.version} et ${VERSION}) : recharger la page`;
    else page.textContent = `Version ${VERSION}`;
  }

  function demarrer(inclinaison) {
    afficherVersion();
    if (!actif) return;
    etat = inclinaison;
    document.body.classList.add("telephone");
    el("partir").addEventListener("click", partir);
    el("continuerPortrait").addEventListener("click", () => { malgrePortrait = true; document.body.classList.add("portrait-accepte"); });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && ecoute) garderAllume(); });
  }

  // Place laissée autour du plateau : sur les côtés en paysage, en haut et en bas en portrait.
  function marges(tutoriel) {
    if (!actif) return null;
    return enPortrait() ? { cote: 0, bas: 0 } : { cote: MARGE_COTE, bas: tutoriel ? 34 : 0 };
  }
  const conseilDepart = () => !actif ? null : gravite
    ? "Incliner le téléphone : la bille roule du côté où ça descend" : "Glisser le doigt : la bille roule dans ce sens";

  return { VERSION, actif, depuisAngles, depuisAccelerometre, tourner, aLEnvers, demarrer, commencer, montrerDepart, enPause, marges, conseilDepart };
})();

if (typeof module !== "undefined") module.exports = { Telephone };
