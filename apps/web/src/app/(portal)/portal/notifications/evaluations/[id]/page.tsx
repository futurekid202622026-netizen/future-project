import { EvaluationReportView } from '@/components/evaluation-report'
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <EvaluationReportView id={id} notification />
}
