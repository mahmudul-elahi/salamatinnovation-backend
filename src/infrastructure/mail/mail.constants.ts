export const MAIL_QUEUE = 'mail';

/** The one job type on the mail queue: deliver an already rendered email. */
export const MAIL_SEND_JOB = 'send';

/** An email ready to deliver. Features render their own templates into this. */
export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

export interface MailJobData {
  to: string;
  mail: RenderedMail;
}
