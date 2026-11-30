import { HomeworkReviewPage } from '@/components/homework-submissions'

export default async function Page({
  params,
}: {
  params: Promise<{ lessonId: string; studentId: string }>
}) {
  const { lessonId, studentId } = await params
  return <HomeworkReviewPage lessonId={lessonId} studentId={studentId} />
}
