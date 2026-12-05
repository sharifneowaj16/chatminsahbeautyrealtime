import { redirect } from 'next/navigation';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/nextauth';
import prisma from '@/lib/prisma';

export default async function ReturnReasonsPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    redirect('/login?redirect=/account/returns');
  }

  const latestEligibleOrder = await prisma.order.findFirst({
    where: {
      userId: session.user.id,
      status: { in: ['DELIVERED', 'SHIPPED'] },
      returns: { none: {} },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });

  if (latestEligibleOrder) {
    redirect(`/account/orders/${latestEligibleOrder.id}/return`);
  }

  redirect('/account/returns');
}
