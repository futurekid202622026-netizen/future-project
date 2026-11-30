'use client'

import type { AttendanceCardMetadata } from '@fk/shared'
import { UserRound } from 'lucide-react'
import Image from 'next/image'
import { useEffect, useState } from 'react'
import styles from './student-id-card.module.css'

export const STUDENT_ID_PRINT_STYLES = `
@page { size: A4; margin: 12mm; }
@media print {
  html:has([data-fk-attendance-card]), body:has([data-fk-attendance-card]) { background: white !important; height: auto !important; min-height: 0 !important; }
  body:has([data-fk-attendance-card]) *:not(:has([data-fk-attendance-card])):not([data-fk-attendance-card]):not([data-fk-attendance-card] *) { display: none !important; }
  body:has([data-fk-attendance-card]) *:has([data-fk-attendance-card]) { display: block !important; position: static !important; width: auto !important; max-width: none !important; min-height: 0 !important; height: auto !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: white !important; overflow: visible !important; }
}
`

function Photo({ blob, name }: { blob: Blob; name: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    // Create only after mounting, so abandoned and StrictMode renders do not retain an image URL.
    void Promise.resolve().then(() => {
      if (!active) return
      objectUrl = URL.createObjectURL(blob)
      setUrl(objectUrl)
    })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [blob])
  return url ? (
    <Image
      src={url}
      width={240}
      height={320}
      unoptimized
      loading="eager"
      alt={`صورة ${name}`}
      className={styles.photo}
      data-student-photo
    />
  ) : (
    <div className={styles.emptyPhoto}>تحميل الصورة…</div>
  )
}

export function StudentIdCard({
  identity,
  cardId,
  qr,
  photo,
  photoLoading,
}: {
  identity: AttendanceCardMetadata
  cardId?: string
  qr?: string
  photo?: Blob
  photoLoading: boolean
}) {
  const longDetails = [identity.className, identity.branchName, identity.educationStageName].some(
    (value) => (value?.length ?? 0) > 22,
  )
  return (
    <article
      className={styles.card}
      dir="rtl"
      aria-label={`كارت الطالب ${identity.studentName}`}
      data-fk-attendance-card={cardId && qr ? true : undefined}
      data-card-id={cardId}
    >
      <header className={styles.header}>
        <div>
          <div className={styles.brand}>فيوتشر كيد</div>
          <div className={styles.subtitle}>بطاقة تعريف الطالب</div>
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
            <Photo key={photo.size + ':' + photo.type} blob={photo} name={identity.studentName} />
          ) : (
            <div className={styles.emptyPhoto}>
              <UserRound aria-hidden />
              <span>{photoLoading ? 'تحميل الصورة…' : 'صورة الطفل'}</span>
            </div>
          )}
        </div>
        <div className={styles.identity}>
          <p
            className={`${styles.name} ${identity.studentName.length > 48 ? styles.longName : ''}`}
          >
            {identity.studentName}
          </p>
          <div className={styles.details}>
            <dl className={`${styles.fields} ${longDetails ? styles.longDetails : ''}`}>
              <div>
                <dt>الفصل</dt>
                <dd>{identity.className ?? 'بدون فصل'}</dd>
              </div>
              <div>
                <dt>الفرع</dt>
                <dd>{identity.branchName ?? 'غير محدد'}</dd>
              </div>
              <div>
                <dt>المرحلة</dt>
                <dd>{identity.educationStageName ?? 'غير محددة'}</dd>
              </div>
            </dl>
            {qr ? (
              <Image
                src={qr}
                width={560}
                height={560}
                unoptimized
                loading="eager"
                alt={`رمز QR لحضور ${identity.studentName}`}
                className={styles.qr}
              />
            ) : (
              <div className={styles.emptyQr}>QR بعد إصدار الكارت</div>
            )}
          </div>
        </div>
      </div>
      <footer className={styles.footer}>
        <span>كارت الحضور</span>
        <span dir="ltr">STUDENT ID</span>
      </footer>
    </article>
  )
}
