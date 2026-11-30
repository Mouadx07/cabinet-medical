/**
 * Every user-facing string lives here (the coding conventions §6, cahier §9.5): French, formal "vous",
 * action verbs on buttons. Keeping strings in one file leaves room for Arabic (Lot 3).
 */
export const fr = {
  app: {
    name: 'MediCAB',
    titleSuffix: ' · MediCAB',
  },
  apps: {
    patients: 'Patients',
    agenda: 'Agenda',
    'waiting-room': 'Salle d’attente',
    consultations: 'Consultations',
    prescriptions: 'Ordonnances',
    billing: 'Facturation',
    dashboards: 'Tableaux de bord',
    audit: 'Journal d’audit',
    users: 'Utilisateurs',
    settings: 'Paramètres',
  },
  pages: {
    launcher: {
      title: 'Applications',
      heading: 'Vos applications',
    },
    login: {
      title: 'Connexion',
      heading: 'Connexion à MediCAB',
      pending: 'La page de connexion arrive avec la gestion des comptes.',
      serviceDown:
        'Le service MediCAB est momentanément indisponible. Réessayez dans quelques instants.',
    },
    appPlaceholder: {
      pending: 'Cette application est en cours de construction.',
    },
    designSystem: {
      title: 'Design system',
      heading: 'Design system',
      intro: 'Jetons de design de MediCAB (cahier §9.2) : couleurs, typographie et rayons.',
      colors: 'Couleurs',
      light: 'Thème clair',
      dark: 'Thème sombre',
      typography: 'Typographie',
      radii: 'Rayons',
      sample: 'Dossier de M. Amrani',
    },
    notFound: {
      title: 'Page introuvable',
      heading: 'Page introuvable',
      body: 'L’adresse demandée n’existe pas ou a été déplacée.',
    },
    forbidden: {
      title: 'Accès refusé',
      heading: 'Accès refusé',
      body: 'Vous n’avez pas les droits nécessaires pour ouvrir cette page.',
    },
  },
  actions: {
    backToLauncher: 'Retour au lanceur',
    close: 'Fermer la notification',
  },
  tokens: {
    primary: 'Primaire',
    secondary: 'Secondaire',
    bg: 'Fond',
    surface: 'Surface',
    text: 'Texte',
    textMuted: 'Texte secondaire',
    border: 'Bordure',
    success: 'Succès',
    warning: 'Avertissement',
    danger: 'Danger',
    info: 'Information',
  },
  errors: {
    toastSummary: 'Erreur',
    network_error: 'Le serveur est injoignable. Vérifiez votre connexion puis réessayez.',
    validation_error: 'Certains champs sont invalides. Corrigez-les puis réessayez.',
    not_authenticated: 'Votre session a expiré. Reconnectez-vous.',
    permission_denied: 'Vous n’avez pas l’autorisation d’effectuer cette action.',
    not_found: 'L’élément demandé est introuvable.',
    stale_version: 'Cet élément a été modifié entre-temps. Rechargez-le puis réessayez.',
    payload_too_large: 'Les données envoyées sont trop volumineuses.',
    throttled: 'Trop de requêtes. Réessayez dans quelques instants.',
    request_rejected: 'La requête a été refusée. Vérifiez les informations puis réessayez.',
    server_error: 'Une erreur inattendue est survenue. Réessayez plus tard.',
  },
} as const;

export type AppId = keyof typeof fr.apps;
