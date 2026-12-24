import { FormEvent, useEffect, useState } from 'react'
import {
  Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, TextField, Typography
} from '@mui/material'
import { secretApi } from '../api/client'
import {
  SecretVault, WrongSecretError, answerChallenge, createVault, unlock, unlockWithPhrase, wrapPassword
} from '../secret/secretCrypto'
import { apiErrorCode, describeApiError } from '../utils/apiErrors'

const MIN_PASSWORD = 8

/** The new password typed twice, or why it cannot be taken. */
function passwordProblem(password: string, repeated: string): string {
  if (password.length < MIN_PASSWORD) return `Пароль має містити щонайменше ${MIN_PASSWORD} символів`
  return password === repeated ? '' : 'Паролі не збігаються'
}

function PasswordField({ label, value, onChange, autoFocus, isNew }: {
  label: string; value: string; onChange: (value: string) => void; autoFocus?: boolean; isNew?: boolean
}) {
  return (
    <TextField fullWidth size="small" margin="dense" type="password" label={label} value={value} autoFocus={autoFocus}
      autoComplete={isNew ? 'new-password' : 'off'} onChange={e => onChange(e.target.value)} />
  )
}

/** Sets up the one password of all secret folders, and shows the recovery phrase the only time it is there. */
export function SecretSetupDialog({ open, onCancel, onReady }: {
  open: boolean
  onCancel: () => void
  onReady: () => void
}) {
  const [password, setPassword] = useState('')
  const [repeated, setRepeated] = useState('')
  const [made, setMade] = useState<{ vault: SecretVault; phrase: string } | null>(null)
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = made ? '' : passwordProblem(password, repeated)
    setError(problem)
    if (problem) return
    setBusy(true)
    try {
      // Kept by the server only once the phrase is written down: closed before that, there is no vault to be locked out of.
      if (made) {
        await secretApi.createVault(made.vault)
        onReady()
      } else setMade(await createVault(password))
    } catch (err) {
      setError(apiErrorCode(err) === 'exists'
        ? 'Пароль уже створено на іншому пристрої. Закрийте вікно й спробуйте ще раз — ця фраза не діє.'
        : describeApiError(err, 'Не вдалося створити пароль'))
    } finally {
      setBusy(false)
    }
  }

  const copy = () => navigator.clipboard.writeText(made!.phrase).then(() => setCopied(true), () => setError('Не вдалося скопіювати'))

  return (
    <Dialog open={open} maxWidth="xs" fullWidth>
      <form onSubmit={e => void submit(e)}>
        <DialogTitle>{made ? 'Фраза відновлення' : 'Пароль для секретних папок'}</DialogTitle>
        <DialogContent>
          {made ? (
            <>
              <Typography variant="body2">
                Запишіть її й зберігайте окремо від комп'ютера. Якщо забудете пароль, лише вона відкриє фото. Більше її не буде показано.
              </Typography>
              <Typography sx={{
                my: 2, p: 1.5, borderRadius: 1, bgcolor: 'action.hover', textAlign: 'center',
                fontFamily: 'monospace', fontSize: '1.05rem', userSelect: 'all'
              }}>
                {made.phrase}
              </Typography>
              <Button size="small" onClick={() => void copy()}>{copied ? 'Скопійовано' : 'Копіювати'}</Button>
              <FormControlLabel sx={{ display: 'flex', mt: 1 }} label="Фразу збережено"
                control={<Checkbox checked={saved} onChange={e => setSaved(e.target.checked)} />} />
            </>
          ) : (
            <>
              <Typography variant="body2" sx={{ mb: 1 }}>
                Один пароль на всі секретні папки. Він не надсилається на сервер, і скинути його за вас ніхто не зможе.
              </Typography>
              <PasswordField label="Пароль" value={password} onChange={setPassword} autoFocus isNew />
              <PasswordField label="Пароль ще раз" value={repeated} onChange={setRepeated} isNew />
            </>
          )}
          {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={onCancel} disabled={busy}>Скасувати</Button>
          <Button type="submit" variant="contained" disabled={busy || (!!made && !saved)}>
            {busy ? 'Зачекайте…' : 'Далі'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}

/** Asks for the password of a secret folder; with the recovery phrase, sets a new one. */
export function SecretUnlockDialog({ folder, onCancel, onUnlocked }: {
  folder: { path: string; name: string } | null
  onCancel: () => void
  onUnlocked: (key: CryptoKey) => void
}) {
  const [vault, setVault] = useState<SecretVault | null>(null)
  const [forgotten, setForgotten] = useState(false)
  const [password, setPassword] = useState('')
  const [phrase, setPhrase] = useState('')
  const [repeated, setRepeated] = useState('')
  // Opened with the phrase, but the password could not be kept: the folder came with another vault.
  const [foreign, setForeign] = useState<CryptoKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const path = folder?.path
  useEffect(() => {
    setVault(null); setForgotten(false); setForeign(null); setBusy(false); setError('')
    setPassword(''); setPhrase(''); setRepeated('')
    if (!path) return
    let cancelled = false
    secretApi.vault(path).then(({ data }) => {
      if (cancelled) return
      if (data.vault) setVault(data.vault)
      else setError('Ключ до секретних папок не знайдено')
    }).catch(err => { if (!cancelled) setError(describeApiError(err, 'Не вдалося прочитати ключ')) })
    return () => { cancelled = true }
  }, [path])

  const noPassword = !!vault && !vault.password
  const reset = forgotten || noPassword

  const resetPassword = async (folderPath: string, current: SecretVault) => {
    const key = await unlockWithPhrase(current, phrase)
    const wrapped = await wrapPassword(current, phrase, password)
    const { data: challenge } = await secretApi.challenge(folderPath)
    try {
      await secretApi.setPassword({
        folderPath, challengeId: challenge.id, answer: await answerChallenge(key, challenge.data), password: wrapped
      })
    } catch (err) {
      if (apiErrorCode(err) !== 'other_vault') throw err
      setForeign(key)
      return
    }
    onUnlocked(key)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (foreign) { onUnlocked(foreign); return }
    if (!path || !vault) return
    const problem = reset ? passwordProblem(password, repeated) : ''
    setError(problem)
    if (problem) return
    setBusy(true)
    try {
      if (reset) await resetPassword(path, vault)
      else onUnlocked(await unlock(vault, password))
    } catch (err) {
      setError(err instanceof WrongSecretError
        ? (reset ? 'Фраза не підходить' : 'Пароль не підходить')
        : describeApiError(err, 'Не вдалося відкрити папку'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={!!folder} onClose={busy ? undefined : onCancel} maxWidth="xs" fullWidth>
      <form onSubmit={e => void submit(e)}>
        <DialogTitle>{reset ? 'Новий пароль' : `Секретна папка «${folder?.name}»`}</DialogTitle>
        <DialogContent>
          {foreign ? (
            <Alert severity="info">
              Ця папка зашифрована іншим ключем, ніж решта, тож новий пароль для неї не збережено. Відкривайте її фразою відновлення.
            </Alert>
          ) : reset ? (
            <>
              <Typography variant="body2" sx={{ mb: 1 }}>
                {noPassword
                  ? 'Пароля до цієї папки тут немає. Введіть фразу відновлення й задайте новий.'
                  : 'Введіть фразу відновлення, яку було показано під час створення пароля. Новий пароль діятиме для всіх секретних папок.'}
              </Typography>
              <TextField fullWidth size="small" margin="dense" label="Фраза відновлення" value={phrase} autoFocus
                autoComplete="off" onChange={e => setPhrase(e.target.value)}
                inputProps={{ style: { fontFamily: 'monospace' }, spellCheck: false }} />
              <PasswordField label="Новий пароль" value={password} onChange={setPassword} isNew />
              <PasswordField label="Новий пароль ще раз" value={repeated} onChange={setRepeated} isNew />
            </>
          ) : (
            <PasswordField label="Пароль" value={password} onChange={setPassword} autoFocus />
          )}
          {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
        </DialogContent>
        <DialogActions>
          {!reset && vault && (
            <Button sx={{ mr: 'auto' }} disabled={busy}
              onClick={() => { setForgotten(true); setPassword(''); setError('') }}>
              Забули пароль?
            </Button>
          )}
          <Button onClick={onCancel} disabled={busy}>Скасувати</Button>
          <Button type="submit" variant="contained"
            disabled={busy || !vault || (!foreign && (!password || (reset && !phrase.trim())))}>
            {busy ? 'Зачекайте…' : 'Відкрити'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
