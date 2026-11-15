// English + Brazilian Portuguese UI strings. The locale follows the OS
// language reported to the webview; any pt* locale gets pt-BR.
export const lang: 'en' | 'pt' = navigator.language.toLowerCase().startsWith('pt') ? 'pt' : 'en'

const en = {
  queue: 'Queue',
  signOut: 'Sign out',
  tagline: 'Tape in. Family album out.',
  signIn: 'Sign in with VHS Family',
  signInHint: 'Your browser opens to sign in, then hands you back here.',
  pasteHint: "Browser didn't hand you back? Paste the code:",
  pastePlaceholder: 'Paste login code',
  useCode: 'Use code',
  server: 'Server: {url}',

  pickDevice: 'Pick your capture device',
  deviceHint: 'The USB dongle between the VCR and this PC.',
  ffmpegNeeded: 'ffmpeg is needed once to drive the capture hardware.',
  downloadFfmpeg: 'Download ffmpeg',
  downloadingFfmpeg: 'Downloading ffmpeg…',
  scanning: 'Scanning devices…',
  videoSource: 'Video source',
  audioSource: 'Audio source',
  audioNone: '(same as video / none)',
  tapeFormat: 'Tape format',
  standardHint: 'NTSC for the Americas/Japan, PAL for Europe.',
  startRipping: 'Start ripping',
  rescan: 'Rescan',
  noDevice: 'No capture device found. Plug the USB device in, then rescan.',
  startError: 'Could not start capture: {error}',

  recording: 'Recording {device}',
  recordHint: 'Press stop at the end of the tape. The master is saved continuously, so quitting is safe.',
  stop: 'Stop',
  finishing: 'Finishing…',

  editTitle: 'Cut the tape into videos',
  editSubtitle: 'Cut the tape into smaller videos. Each video will be uploaded separately to your album on VHS Family.',
  videoTitle: 'Video {n} title',
  setStart: 'Set start to player time',
  setEnd: 'Set end to player time',
  removeSeg: 'Remove',
  addVideo: '+ Add video',
  continue: 'Continue',

  nameAlbum: 'Name the album',
  landedOne: '1 video will land in a new album on VHS Family.',
  landedMany: '{count} videos will land in a new album on VHS Family.',
  defaultTitle: 'Video {n}',
  albumPlaceholder: 'e.g. Summer 1994 — Lake house',
  upload: 'Upload to VHS Family',
  starting: 'Starting…',
  uploadHint:
    'Uploads continue in the tray if you close the window. Files are deleted from this PC once they are safely uploaded.',

  uploadQueue: 'Upload queue',
  toGoOne: '1 video to go. Closing the window keeps working in the tray.',
  toGoMany: '{count} videos to go. Closing the window keeps working in the tray.',
  allDone: 'All uploads finished. Local copies were deleted.',
  nothingQueued: 'Nothing queued yet.',
  clearFinished: 'Clear finished',
  minimizeToTray: 'Minimize to tray',
  backToRecording: 'Back to recording',
  ripAnother: 'Rip another tape',
  waiting: 'Waiting',
  preparing: 'Preparing',
  uploading: 'Uploading {pct}%',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  retry: 'Retry',
  cancel: 'Cancel',

  sessionExpired: 'Session expired — sign in again to continue uploading.',
  captureFailed: 'Capture failed: {error}',
  captureFailedGeneric: 'Capture failed',
}

const pt: Record<keyof typeof en, string> = {
  queue: 'Fila',
  signOut: 'Sair',
  tagline: 'Entra a fita, sai o álbum de família.',
  signIn: 'Entrar com o VHS Family',
  signInHint: 'O navegador abre para você entrar e depois te devolve para cá.',
  pasteHint: 'O navegador não te devolveu? Cole o código:',
  pastePlaceholder: 'Cole o código de login',
  useCode: 'Usar código',
  server: 'Servidor: {url}',

  pickDevice: 'Escolha o dispositivo de captura',
  deviceHint: 'O adaptador USB entre o videocassete e este PC.',
  ffmpegNeeded: 'O ffmpeg é necessário uma vez para controlar o hardware de captura.',
  downloadFfmpeg: 'Baixar ffmpeg',
  downloadingFfmpeg: 'Baixando ffmpeg…',
  scanning: 'Procurando dispositivos…',
  videoSource: 'Fonte de vídeo',
  audioSource: 'Fonte de áudio',
  audioNone: '(mesma do vídeo / nenhuma)',
  tapeFormat: 'Formato da fita',
  standardHint: 'NTSC para as Américas/Japão, PAL para a Europa.',
  startRipping: 'Começar a digitalizar',
  rescan: 'Procurar de novo',
  noDevice: 'Nenhum dispositivo de captura encontrado. Conecte o dispositivo USB e procure de novo.',
  startError: 'Não foi possível iniciar a captura: {error}',

  recording: 'Gravando {device}',
  recordHint: 'Aperte Parar no fim da fita. O master é salvo continuamente, então fechar é seguro.',
  stop: 'Parar',
  finishing: 'Finalizando…',

  editTitle: 'Corte a fita em vídeos',
  editSubtitle: 'Corte a fita em vídeos menores. Cada vídeo será enviado separadamente para o seu álbum no VHS Family.',
  videoTitle: 'Título do vídeo {n}',
  setStart: 'Marcar início no tempo do player',
  setEnd: 'Marcar fim no tempo do player',
  removeSeg: 'Remover',
  addVideo: '+ Adicionar vídeo',
  continue: 'Continuar',

  nameAlbum: 'Dê um nome ao álbum',
  landedOne: '1 vídeo vai para um novo álbum no VHS Family.',
  landedMany: '{count} vídeos vão para um novo álbum no VHS Family.',
  defaultTitle: 'Vídeo {n}',
  albumPlaceholder: 'ex.: Verão de 1994 — Casa do lago',
  upload: 'Enviar para o VHS Family',
  starting: 'Iniciando…',
  uploadHint:
    'Os envios continuam na bandeja se você fechar a janela. Os arquivos são apagados deste PC depois de enviados.',

  uploadQueue: 'Fila de envios',
  toGoOne: 'Falta 1 vídeo. Fechar a janela mantém o trabalho na bandeja.',
  toGoMany: 'Faltam {count} vídeos. Fechar a janela mantém o trabalho na bandeja.',
  allDone: 'Todos os envios terminaram. As cópias locais foram apagadas.',
  nothingQueued: 'Nada na fila ainda.',
  clearFinished: 'Limpar concluídos',
  minimizeToTray: 'Minimizar para a bandeja',
  backToRecording: 'Voltar à gravação',
  ripAnother: 'Digitalizar outra fita',
  waiting: 'Aguardando',
  preparing: 'Preparando',
  uploading: 'Enviando {pct}%',
  done: 'Concluído',
  failed: 'Falhou',
  cancelled: 'Cancelado',
  retry: 'Tentar de novo',
  cancel: 'Cancelar',

  sessionExpired: 'Sessão expirada — entre de novo para continuar os envios.',
  captureFailed: 'Falha na captura: {error}',
  captureFailedGeneric: 'Falha na captura',
}

export type StringKey = keyof typeof en

export function t(key: StringKey, vars?: Record<string, string | number>): string {
  let s: string = (lang === 'pt' ? pt[key] : en[key]) ?? en[key]
  for (const [k, v] of Object.entries(vars ?? {})) s = s.replaceAll(`{${k}}`, String(v))
  return s
}
