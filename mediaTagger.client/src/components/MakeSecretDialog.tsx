import { useEffect, useState } from 'react'
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Typography
} from '@mui/material'
import axios from 'axios'
import { SealResult, secretApi } from '../api/client'
import { describeApiError } from '../utils/apiErrors'
import { SecretSetupDialog } from './SecretVaultDialog'

const FAILED_SHOWN = 20

/** Files left readable in a secret folder, and why that may be. */
export function NotSealed({ files }: { files: string[] }) {
  if (!files.length) return null
  return (
    <Alert severity="warning" sx={{ mt: 1.5 }}>
      Не вдалося зашифрувати: {files.length}. Ці файли досі лежать у папці відкрито. Найчастіше файл зайнятий іншою
      програмою: закрийте її й відкрийте папку ще раз, і вони зашифруються.
      <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2, wordBreak: 'break-all' }}>
        {files.slice(0, FAILED_SHOWN).map(file => <li key={file}>{file}</li>)}
        {files.length > FAILED_SHOWN && <li>…</li>}
      </Box>
    </Alert>
  )
}

/** Warns that hiding a folder is for good, sets the password up when there is none yet, and encrypts. */
export function MakeSecretDialog({ folder, onCancel, onDone }: {
  folder: { path: string; name: string } | null
  onCancel: () => void
  /** The folder is secret now, even if some files are not encrypted yet. */
  onDone: (path: string) => void
}) {
  const [hasVault, setHasVault] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<SealResult | null>(null)

  useEffect(() => {
    setHasVault(null); setBusy(false); setError(''); setResult(null)
    if (!folder) return
    let cancelled = false
    secretApi.vault()
      .then(({ data }) => { if (!cancelled) setHasVault(!!data.vault) })
      .catch(err => { if (!cancelled) setError(describeApiError(err, 'Не вдалося прочитати ключ')) })
    return () => { cancelled = true }
  }, [folder])

  const run = async () => {
    if (!folder) return
    setBusy(true)
    setError('')
    try {
      const { data } = await secretApi.makeSecret(folder.path)
      setResult(data)
      onDone(folder.path)
    } catch (err) {
      // The server carries on without the window, so a lost connection is not a failure.
      setError(axios.isAxiosError(err) && !err.response
        ? "Зв'язок із сервером перервався. Він міг продовжити шифрування сам: перевірте папку за кілька хвилин."
        : describeApiError(err, 'Не вдалося сховати папку'))
    } finally {
      setBusy(false)
    }
  }

  if (folder && hasVault === false)
    return <SecretSetupDialog open onCancel={onCancel} onReady={() => setHasVault(true)} />

  return (
    <Dialog open={!!folder} onClose={busy ? undefined : onCancel} maxWidth="sm" fullWidth>
      <DialogTitle>{result ? 'Папка тепер секретна' : `Зробити «${folder?.name}» секретною?`}</DialogTitle>
      <DialogContent>
        {result ? (
          <Typography variant="body2">Зашифровано файлів: {result.sealed}.</Typography>
        ) : (
          <>
            <Alert severity="warning" sx={{ mb: 1.5 }}>
              Це назавжди. Повернути папку назад чи дістати з неї файли застосунок не вміє — лише показати їх після введення пароля.
            </Alert>
            <Typography variant="body2" component="ul" sx={{ m: 0, pl: 2.5 }}>
              <li>Кожен файл шифрується, після перевірки копії оригінал видаляється, не в кошик.</li>
              <li>Назви, теги й дати теж шифруються. Папка зникає з пошуку, мапи, облич і спогадів.</li>
              <li>Підпапки зливаються в один альбом.</li>
              <li>Відео показуватимуться лише кадром, без відтворення. Теги змінити не вийде.</li>
              <li>Забудете і пароль, і фразу відновлення — фото втрачено.</li>
              <li>Старі резервні копії, знімки диска й копії тегів застосунок не чистить.</li>
            </Typography>
            {busy && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="caption" color="text.secondary">
                  Шифрування… Велика папка займе кілька хвилин. Не вимикайте комп'ютер із фото.
                </Typography>
                <LinearProgress sx={{ mt: 0.5 }} />
              </Box>
            )}
          </>
        )}
        {result && <NotSealed files={result.failed} />}
        {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        {result ? <Button variant="contained" onClick={onCancel}>Закрити</Button> : (
          <>
            <Button onClick={onCancel} disabled={busy}>Скасувати</Button>
            <Button variant="contained" color="error" disabled={busy || !hasVault} onClick={() => void run()}>
              Зашифрувати
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}
