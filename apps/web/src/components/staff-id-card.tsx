'use client'

import type { StaffAttendanceCardMetadata } from '@fk/shared'
import { UserRound } from 'lucide-react'
import Image from 'next/image'
import { useEffect, useState } from 'react'
import { ROLE_LABELS } from '@/lib/format'
import styles from './student-id-card.module.css'

export const STAFF_ID_PRINT_STYLES = `
@page { size: A4; margin: 12mm; }
@media print {
  html:has([data-fk-staff-attendance-card]), body:has([data-fk-staff-attendance-card]) { background: white !important; height: auto !important; min-height: 0 !important; }
  body:has([data-fk-staff-attendance-card]) *:not(:has([data-fk-staff-attendance-card])):not([data-fk-staff-attendance-card]):not([data-fk-staff-attendance-card] *) { display: none !important; }
  body:has([data-fk-staff-attendance-card]) *:has([data-fk-staff-attendance-card]) { display: block !important; position: static !important; width: auto !important; max-width: none !important; min-height: 0 !important; height: auto !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: white !important; overflow: visible !important; }
}
`

type PhotoReady = (blob: Blob, image: HTMLImageElement) => void

function Photo({ blob, name, onReady }: { blob: Blob; name: string; onReady?: PhotoReady }) {
  const [source, setSource] = useState<{ blob: Blob; url: string } | null>(null)
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    void Promise.resolve().then(() => {
      if (!active) return
      objectUrl = URL.createObjectURL(blob)
      setSource({ blob, url: objectUrl })
    })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [blob])
  // A refreshed Blob must never render the URL that its previous effect is revoking.
  return source?.blob === blob ? (
    <Image
      src={source.url}
      width={240}
      height={320}
      unoptimized
      loading="eager"
      alt={`صورة ${name}`}
      className={styles.photo}
      data-staff-photo
      onLoad={(event) => onReady?.(blob, event.currentTarget)}
    />
  ) : (
    <div className={styles.emptyPhoto}>تحميل الصورة…</div>
  )
}

export function StaffIdCard({
  identity,
  cardId,
  qr,
  photo,
  photoLoading,
  onPhotoReady,
}: {
  identity: StaffAttendanceCardMetadata
  cardId?: string
  qr?: string
  photo?: Blob
  photoLoading: boolean
  onPhotoReady?: PhotoReady
}) {
  const roleName = ROLE_LABELS[identity.role] ?? identity.role
  const longDetails = [roleName, identity.branchName].some((value) => (value?.length ?? 0) > 22)
  return (
    <article
      className={styles.card}
      dir="rtl"
      aria-label={`كارت الموظف ${identity.userName}`}
      data-fk-staff-attendance-card={cardId && qr ? true : undefined}
      data-card-id={cardId}
    >
      <header className={styles.header}>
        <div>
          <div className={styles.brand}>فيوتشر كيد</div>
          <div className={styles.subtitle}>بطاقة تعريف الموظف</div>
        </div>
        <Image
          src="/media/logo.png"
          width={80}
          height={80}
          unoptimized
          loading="eager"
          alt=""
          className={styles.logo}
        />
      </header>
      <div className={styles.body}>
        <div className={styles.portrait}>
          {photo ? (
            <Photo
              key={photo.size + ':' + photo.type}
              blob={photo}
              name={identity.userName}
              onReady={onPhotoReady}
            />
          ) : (
            <div className={styles.emptyPhoto}>
              <UserRound aria-hidden />
              <span>{photoLoading ? 'تحميل الصورة…' : 'صورة الموظف'}</span>
            </div>
          )}
        </div>
        <div className={styles.identity}>
          <p className={`${styles.name} ${identity.userName.length > 48 ? styles.longName : ''}`}>
            {identity.userName}
          </p>
          <div className={styles.details}>
            <dl className={`${styles.fields} ${longDetails ? styles.longDetails : ''}`}>
              <div>
                <dt>الدور</dt>
                <dd>{roleName}</dd>
              </div>
              <div>
                <dt>الفرع</dt>
                <dd>{identity.branchName ?? 'غير محدد'}</dd>
              </div>
            </dl>
            {qr ? (
              <Image
                src={qr}
                width={560}
                height={560}
                unoptimized
                loading="eager"
                alt={`رمز QR لحضور وانصراف ${identity.userName}`}
                className={styles.qr}
              />
            ) : (
              <div className={styles.emptyQr}>QR بعد إصدار الكارت</div>
            )}
          </div>
        </div>
      </div>
      <footer className={styles.footer}>
        <span>كارت الحضور والانصراف</span>
        <span dir="ltr">EMPLOYEE ID</span>
      </footer>
    </article>
  )
}
