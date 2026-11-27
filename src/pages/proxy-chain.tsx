import {
  AddRounded,
  DeleteOutlineRounded,
  EditOutlined,
  LinkRounded,
} from '@mui/icons-material'
import {
  alpha,
  Box,
  Button,
  Chip,
  IconButton,
  Tooltip,
  Typography,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { BaseDialog, BaseEmpty, BasePage } from '@/components/base'
import { LandingProxyEditor } from '@/components/proxy-chain/landing-proxy-editor'
import {
  BUILTIN_OUTBOUNDS,
  landingTypeOf,
  selectLandingOutbounds,
  type LandingProxy,
} from '@/components/proxy-chain/landing-proxy-model'
import { useVerge } from '@/hooks/use-verge'
import { useProxiesData } from '@/providers/app-data-context'
import { showNotice } from '@/services/notice-service'

type EditorState = { item: LandingProxy | null } | null

const ProxyChainPage = () => {
  const { t } = useTranslation()
  const { verge, patchVerge } = useVerge()
  const { proxyView } = useProxiesData()
  const [editor, setEditor] = useState<EditorState>(null)
  const [deleting, setDeleting] = useState<LandingProxy | null>(null)

  const landingProxies = useMemo(
    () => verge?.landing_proxies ?? [],
    [verge?.landing_proxies],
  )
  const landingNames = useMemo(
    () => new Set(landingProxies.map(({ name }) => name)),
    [landingProxies],
  )
  const outbounds = useMemo(
    () => selectLandingOutbounds(proxyView, landingNames),
    [landingNames, proxyView],
  )
  const activeNames = useMemo(
    () =>
      proxyView
        ? new Set(Object.values(proxyView.records).map(({ name }) => name))
        : null,
    [proxyView],
  )

  const takenNames = useMemo(() => {
    const editing = editor?.item?.uid
    return new Set([
      ...BUILTIN_OUTBOUNDS,
      ...outbounds.groups,
      ...outbounds.nodes,
      ...landingProxies
        .filter(({ uid }) => uid !== editing)
        .map(({ name }) => name),
    ])
  }, [editor, landingProxies, outbounds])

  const saveList = (next: LandingProxy[]) =>
    patchVerge({ landing_proxies: next })

  const onSubmit = async (item: LandingProxy) => {
    const exists = landingProxies.some(({ uid }) => uid === item.uid)
    await saveList(
      exists
        ? landingProxies.map((current) =>
            current.uid === item.uid ? item : current,
          )
        : [...landingProxies, item],
    )
  }

  const onConfirmDelete = useLockFn(async () => {
    if (!deleting) return
    try {
      await saveList(landingProxies.filter(({ uid }) => uid !== deleting.uid))
      setDeleting(null)
    } catch (err) {
      showNotice.error('proxies.landing.errors.saveFailed', err)
    }
  })

  return (
    <BasePage
      title={t('proxies.landing.title')}
      contentStyle={
        landingProxies.length === 0 ? { height: '100%' } : undefined
      }
      header={
        <Button
          size="small"
          variant="contained"
          startIcon={<AddRounded />}
          onClick={() => setEditor({ item: null })}
        >
          {t('proxies.landing.actions.add')}
        </Button>
      }
    >
      <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('proxies.landing.description')}
        </Typography>

        {landingProxies.length === 0 ? (
          <BaseEmpty textKey="proxies.landing.empty" />
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {landingProxies.map((item) => {
              const type = landingTypeOf(item.params)
              const inactive =
                activeNames !== null && !activeNames.has(item.name)
              return (
                <Box
                  key={item.uid}
                  sx={({ palette }) => ({
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1.5,
                    px: 2,
                    py: 1.25,
                    borderRadius: 2,
                    border: `1px solid ${palette.divider}`,
                    backgroundColor:
                      palette.mode === 'dark'
                        ? alpha(palette.common.white, 0.03)
                        : palette.background.paper,
                  })}
                >
                  <LinkRounded color="primary" />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Typography sx={{ fontWeight: 500 }} noWrap>
                        {item.name}
                      </Typography>
                      {type && (
                        <Chip label={type} size="small" variant="outlined" />
                      )}
                      {inactive && (
                        <Tooltip
                          title={t('proxies.landing.status.inactiveHint', {
                            relay: item.relay,
                          })}
                        >
                          <Chip
                            label={t('proxies.landing.status.inactive')}
                            size="small"
                            color="warning"
                          />
                        </Tooltip>
                      )}
                    </Box>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {item.relay} → {item.name}
                    </Typography>
                  </Box>
                  <IconButton
                    size="small"
                    title={t('shared.actions.edit')}
                    onClick={() => setEditor({ item })}
                  >
                    <EditOutlined fontSize="small" />
                  </IconButton>
                  <IconButton
                    size="small"
                    color="error"
                    title={t('shared.actions.delete')}
                    onClick={() => setDeleting(item)}
                  >
                    <DeleteOutlineRounded fontSize="small" />
                  </IconButton>
                </Box>
              )
            })}
          </Box>
        )}
      </Box>

      {editor && (
        <LandingProxyEditor
          item={editor.item}
          outbounds={outbounds}
          takenNames={takenNames}
          onClose={() => setEditor(null)}
          onSubmit={onSubmit}
        />
      )}

      <BaseDialog
        open={deleting !== null}
        title={t('proxies.landing.delete.title')}
        okBtn={t('shared.actions.delete')}
        cancelBtn={t('shared.actions.cancel')}
        contentSx={{ width: { xs: 320, sm: 420 } }}
        onOk={onConfirmDelete}
        onCancel={() => setDeleting(null)}
        onClose={() => setDeleting(null)}
      >
        <Typography variant="body2">
          {t('proxies.landing.delete.message', { name: deleting?.name ?? '' })}
        </Typography>
      </BaseDialog>
    </BasePage>
  )
}

export default ProxyChainPage
