// Jouer sur un téléphone, dans le navigateur : inclinaison, affichage en paysage, écran qui reste allumé.
// Sur PC et sur la tablette (qui a sa passerelle), ce fichier ne change rien.
const Telephone = (() => {
  const G = 9.81;
  const PENTE_MAX = 0.5;                 // comme au doigt : au plus ~30° d'inclinaison utile
  const MARGE_COTE = 88;                 // pixels gardés de chaque côté du plateau pour les boutons

  // Gravité dans le plan de l'écran (x droite, y bas, en m/s²), à partir des angles donnés par le
  // navigateur et de la rotation de l'affichage (0, 90, 180 ou 270°).
  function graviteEcran(beta, gamma, angle) {
    const b = beta * Math.PI / 180, g = gamma * Math.PI / 180;
    const x = G * Math.cos(b) * Math.sin(g), y = G * Math.sin(b);     // téléphone tenu droit
    switch (((angle % 360) + 360) % 360) {
      case 90: return { x: y, y: -x };
      case 180: return { x: -x, y: -y };
      case 270: return { x: -y, y: x };
      default: return { x, y };
    }
  }

  // Écran tenu à l'envers : son bord haut est nettement plus bas que son bord bas (à plat, on ne peut pas savoir).
  // Quand l'écran regarde vers le sol (on joue allongé), on ne conclut rien.
  function aLEnvers(beta, gamma, angle) {
    const versLeHaut = Math.cos(beta * Math.PI / 180) * Math.cos(gamma * Math.PI / 180) > 0;
    return versLeHaut && graviteEcran(beta, gamma, angle).y < -1.2;     // environ 7°
  }

  const dansNavigateur = typeof window !== "undefined" && typeof document !== "undefined";
  const passerelle = dansNavigateur && !!window.webkit?.messageHandlers?.marblemaze;
  // Écran tactile dont le petit côté fait moins de 520 pixels : un téléphone, pas une tablette.
  const actif = dansNavigateur && !passerelle && matchMedia("(pointer: coarse)").matches
    && Math.min(screen.width, screen.height) < 520;

  const CLE = "marblemaze.commande";     // « inclinaison » ou « doigt »
  let commande = "inclinaison", etat = null, repos = null, ecoute = false, angleVu = null;
  let malgrePortrait = false, veille = null;
  let sens = 1, derniers = null, departVisible = false, attente = null, debutDepart = 0;     // sens : -1 si ce navigateur donne les angles à l'envers
  if (actif) try { commande = localStorage.getItem(CLE) || commande; } catch { /* sans mémoire */ }

  const angleEcran = () => screen.orientation?.angle ?? window.orientation ?? 0;
  const borner = v => Math.max(-G * PENTE_MAX, Math.min(G * PENTE_MAX, v));

  function pente({ beta, gamma, angle }) {
    const p = graviteEcran(beta, gamma, angle);
    return { x: p.x * sens, y: p.y * sens };
  }

  // La position dans laquelle le téléphone est tenu devient « à plat » : on peut jouer assis ou allongé.
  function recentrer() {
    if (!actif) return;
    repos = derniers && derniers.angle === angleEcran() ? pente(derniers) : null;     // sinon, à la prochaine mesure
    if (etat?.source === "telephone") { etat.gx = 0; etat.gy = 0; }
  }

  function recevoir(e) {
    if (commande !== "inclinaison" || e.beta === null || e.gamma === null) return;
    const angle = angleEcran();
    derniers = { beta: e.beta, gamma: e.gamma, angle };
    if (angle !== angleVu) { angleVu = angle; recentrer(); }
    if (departVisible) verifierSens();
    const p = pente(derniers);
    repos ??= p;
    etat.source = "telephone";
    etat.gx = borner(p.x - repos.x);
    etat.gy = borner(p.y - repos.y);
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
    const envers = !!derniers && (sens === 1 ? aLEnvers(derniers.beta, derniers.gamma, derniers.angle)
                                             : aLEnvers(derniers.beta, derniers.gamma, derniers.angle + 180));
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
  const enPause = () => departVisible || (enPortrait() && !malgrePortrait && !document.body.classList.contains("au-menu"));

  function demarrer(inclinaison) {
    if (!actif) return;
    etat = inclinaison;
    document.body.classList.add("telephone");
    const boutonCommande = document.getElementById("commande"), boutonRecentrer = document.getElementById("recentrer");
    const afficher = () => {
      boutonCommande.textContent = commande === "inclinaison" ? "📱 Commande : inclinaison" : "👆 Commande : doigt";
      boutonRecentrer.hidden = commande !== "inclinaison";
    };
    boutonCommande.hidden = false;
    boutonCommande.addEventListener("click", () => { changerCommande(commande === "inclinaison" ? "doigt" : "inclinaison"); afficher(); });
    boutonRecentrer.addEventListener("click", commencer);
    document.getElementById("continuerPortrait").addEventListener("click", () => { malgrePortrait = true; document.body.classList.add("portrait-accepte"); commencer(); });
    document.getElementById("partir").addEventListener("click", partir);
    document.getElementById("dejaEnHaut").addEventListener("click", () => { sens = -sens; verifierSens(); });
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

  return { actif, graviteEcran, aLEnvers, demarrer, commencer, montrerDepart, recentrer, enPause, marges, conseilDepart };
})();

if (typeof module !== "undefined") module.exports = { Telephone };
