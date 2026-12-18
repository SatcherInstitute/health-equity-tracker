import { useState } from 'react'
import { reportProviderSteps } from '../../reports/ReportProviderSteps'
import { saveCardImage } from '../cardImageExportUtils'
import type { PopoverElements } from './usePopover'
import type { ScrollableHashId } from './useStepObserver'

// Consolidated functionality for exporting card images as links, saved images, clipboard images, etc
export function useCardImage(
  cardMenuPopover: PopoverElements,
  scrollToHash: ScrollableHashId,
  downloadTitle?: string,
) {
  const [isThinking, setIsThinking] = useState(false)
  const [confirmationOpen, setConfirmationOpen] = useState(false)
  const [errorOpen, setErrorOpen] = useState(false)
  const [imgDataUrl, setImgDataUrl] = useState<string | null>(null)

  const cardName = reportProviderSteps[scrollToHash].label
  const cardUrlWithHash = cardLinkUrl(window.location.href, scrollToHash)

  const handleImageAction = async (
    destination: 'clipboard' | 'download',
    isRowOfTwo: boolean = false,
  ) => {
    if (destination === 'clipboard') {
      setConfirmationOpen(false)
      setErrorOpen(false)
    }

    setIsThinking(true)
    try {
      const result = await saveCardImage({
        cardId: scrollToHash,
        cardTitle: downloadTitle || cardName,
        destination,
        isRowOfTwo,
      })
      if (destination === 'clipboard') {
        if (typeof result === 'string') {
          setErrorOpen(false)
          setImgDataUrl(result)
          setConfirmationOpen(true)
        } else {
          setConfirmationOpen(false)
          setErrorOpen(true)
        }
      }
      if (destination === 'download') {
        cardMenuPopover?.close()
      }
    } finally {
      setIsThinking(false)
    }
  }

  return {
    cardName,
    cardUrlWithHash,
    isThinking,
    setIsThinking,
    imgDataUrl,
    confirmationOpen,
    errorOpen,
    handleCopyImgToClipboard: () => handleImageAction('clipboard'),
    handleDownloadImg: () => handleImageAction('download'),
    handleDownloadRowImg: () => handleImageAction('download', true),
    handleCopyRowImgToClipboard: () => handleImageAction('clipboard', true),
    handleCopyLink: async () => {
      if (cardUrlWithHash) {
        await navigator.clipboard.writeText(cardUrlWithHash)
        setConfirmationOpen(true)
      }
    },
    handleClose: () => {
      setIsThinking(false)
      setConfirmationOpen(false)
      setErrorOpen(false)
      cardMenuPopover.close()
      setImgDataUrl(null)
    },
  }
}

// The link a card's share menu hands out. Browsers never send the `#hash` to
// the server, so the `card` param names the card too; the server reads it to
// pick the share image (server/AGENTS.md, Link previews).
export function cardLinkUrl(href: string, cardId: ScrollableHashId): string {
  const url = new URL(href)
  url.searchParams.set(SHARE_CARD_PARAM, cardId)
  url.hash = cardId
  return url.toString()
}

export const SHARE_CARD_PARAM = 'card'
