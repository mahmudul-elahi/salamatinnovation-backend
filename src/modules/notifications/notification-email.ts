import { defineEmailTemplate } from '../email-templates/email-template.js';

/** The email copy of a notification, when the sender asks for one. */
export const NOTIFICATION_EMAIL = defineEmailTemplate({
  key: 'notifications.notice',
  group: 'notifications',
  name: 'Notification',
  description:
    'Sent with an in-app notification when the feature also emails it (announcements, leave decisions…).',
  tags: {
    name: { description: "The person's name", sample: 'Farhana Akter' },
    title: {
      description: 'The notification title',
      sample: 'Your leave request was approved',
      required: true,
    },
    body: {
      description: 'The notification text (may be empty)',
      sample: 'Annual leave, 12–14 December.',
    },
    link_url: {
      description: 'Where it opens in the app',
      sample: 'https://app.example.com/admin/hrm/leave',
    },
  },
  subject: '{title}',
  body: `<p>Hello {name},</p>
<h2 style="color: #1a1a1a;">{title}</h2>
<p>{body}</p>
<p style="text-align: center; margin: 28px 0;"><a href="{link_url}" style="background-color: #2b8768; color: #ffffff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold;">Open in {app_name}</a></p>`,
});
