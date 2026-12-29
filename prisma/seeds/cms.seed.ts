import {
  type Prisma,
  type PrismaClient,
  ReviewStatus,
  SliderPlacement,
  Weekday,
} from '@prisma/client';

const day = (text: string) => new Date(`${text}T00:00:00Z`);

/**
 * A little of every kind of website content. Each part is skipped once its
 * table has rows. Photos, outlet galleries and job applicants are left out:
 * they need uploaded files.
 */
export async function seedCms(prisma: PrismaClient): Promise<void> {
  console.log('[SEED] Seeding demo website content...');
  const store = await prisma.branch.findFirst({
    where: { type: 'ONLINE' },
    orderBy: { name: 'asc' },
    select: { id: true, name: true },
  });
  const product = await prisma.product.findFirst({
    where: { isOnline: true, posOnly: false, deletedAt: null },
    orderBy: { slug: 'asc' },
    select: { id: true },
  });

  if (store && (await prisma.page.count()) === 0) {
    await prisma.page.create({
      data: {
        storefrontId: store.id,
        title: 'About us',
        slug: 'about-us',
        metaTitle: `About ${store.name}`,
        blocks: [
          {
            id: 'intro',
            type: 'section',
            props: {},
            isActive: true,
            children: [
              {
                id: 'intro-heading',
                type: 'heading',
                props: { text: `About ${store.name}`, level: 1 },
                isActive: true,
                children: [],
              },
              {
                id: 'intro-text',
                type: 'paragraph',
                props: { text: 'Phones and gadgets with a real warranty.' },
                isActive: true,
                children: [],
              },
            ],
          },
        ] satisfies Prisma.InputJsonValue,
      },
    });
  }
  if ((await prisma.slider.count()) === 0) {
    await prisma.slider.createMany({
      data: [
        {
          heading: 'New phones are here',
          buttonText: 'Shop now',
          url: '/shop',
        },
        {
          placement: SliderPlacement.BANNER,
          heading: 'Pay in 12 months',
          url: '/emi',
        },
      ],
    });
  }
  if ((await prisma.popup.count()) === 0) {
    await prisma.popup.create({
      data: { name: 'Winter sale', url: '/flash-sale' },
    });
  }
  if (product && (await prisma.reel.count()) === 0) {
    await prisma.reel.create({
      data: {
        productId: product.id,
        videoUrl: 'https://www.youtube.com/shorts/aqz-KE-bpKQ',
      },
    });
  }
  if (product && (await prisma.review.count()) === 0) {
    await prisma.review.createMany({
      data: [
        {
          productId: product.id,
          customerName: 'Demo Customer',
          rating: 5,
          comment: 'Exactly as described.',
          status: ReviewStatus.APPROVED,
          isStaffEntry: true,
        },
        {
          productId: product.id,
          customerName: 'Demo Visitor',
          rating: 4,
          comment: 'Good phone, slow delivery.',
          isStaffEntry: true,
        },
      ],
    });
  }
  if ((await prisma.faqCategory.count()) === 0) {
    await prisma.faqCategory.create({
      data: {
        name: 'Orders',
        slug: 'orders',
        faqs: {
          create: {
            question: 'How long does delivery take?',
            answer: '<p>One day in Dhaka, three days elsewhere.</p>',
            questionBn: 'ডেলিভারি কত দিনে হয়?',
            answerBn: '<p>ঢাকায় এক দিন, বাইরে তিন দিন।</p>',
          },
        },
      },
    });
  }
  if ((await prisma.newsPost.count()) === 0) {
    await prisma.newsPost.create({
      data: {
        heading: 'A new shop in Dhanmondi',
        slug: 'a-new-shop-in-dhanmondi',
        description: '<p>Visit us from next week.</p>',
        metaTitle: 'New Salamat shop in Dhanmondi',
        metaDescription:
          'Phones, tablets and repairs: our Dhanmondi shop opens next week.',
      },
    });
  }
  if ((await prisma.blogCategory.count()) === 0) {
    const tag = await prisma.blogTag.upsert({
      where: { slug: 'tips' },
      create: { name: 'Tips', slug: 'tips' },
      update: {},
    });
    await prisma.blogCategory.create({
      data: {
        name: 'Guides',
        slug: 'guides',
        posts: {
          create: {
            title: 'How to check a phone warranty',
            slug: 'how-to-check-a-phone-warranty',
            excerpt: 'Two minutes before you pay.',
            content: '<p>Look up the IMEI on our website.</p>',
            readingTime: 2,
            isFeatured: true,
            isPublished: true,
            publishedAt: day('2026-11-01'),
            tags: { create: { tagId: tag.id } },
          },
        },
      },
    });
  }
  if ((await prisma.teamMember.count()) === 0) {
    await prisma.teamMember.create({
      data: { name: 'Demo Manager', designation: 'Store manager' },
    });
  }
  if ((await prisma.outlet.count()) === 0) {
    const area = await prisma.area.findFirst({
      where: { district: { name: 'Dhaka' } },
      orderBy: { name: 'asc' },
    });
    await prisma.outlet.create({
      data: {
        name: 'Dhaka outlet',
        slug: 'dhaka-outlet',
        address: 'Level 5, Demo Mall',
        districtId: area?.districtId,
        areaId: area?.id,
        opensAt: '10:00',
        closesAt: '20:00',
        closedOn: Weekday.TUESDAY,
      },
    });
  }
  if ((await prisma.career.count()) === 0) {
    await prisma.career.create({
      data: {
        heading: 'Sales executive',
        slug: 'sales-executive',
        vacancies: 2,
        type: 'Full time',
        description: '<p>Help customers choose their next phone.</p>',
      },
    });
  }
  if ((await prisma.happyCustomer.count()) === 0) {
    await prisma.happyCustomer.create({
      data: {
        name: 'Demo Customer',
        quote: 'Fast and friendly.',
        rating: 5,
        date: day('2026-11-15'),
      },
    });
  }
  if ((await prisma.pressArticle.count()) === 0) {
    await prisma.pressArticle.create({
      data: {
        outlet: 'Demo Daily',
        headline: 'Gadget shop opens online store',
        url: 'https://example.com/gadget-shop',
        date: day('2026-10-20'),
      },
    });
  }
  if ((await prisma.vlog.count()) === 0) {
    await prisma.vlog.create({
      data: {
        title: 'Inside our service centre',
        videoUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
        date: day('2026-11-20'),
      },
    });
  }
  if ((await prisma.contactMessage.count()) === 0) {
    await prisma.contactMessage.create({
      data: {
        name: 'Demo Visitor',
        email: 'visitor@example.com',
        subject: 'Do you deliver to Sylhet?',
        message: 'I would like to order a phone.',
      },
    });
  }
}
