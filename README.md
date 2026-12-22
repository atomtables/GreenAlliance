# The Green Alliance
app designed to make the adminstration and organisation of FRC teams just that much simpler. currently in canary dev coal mine, has like 2 features implemented. planned beta 2027 season.
## run?
`npm install`
`cp .env.example .env`
`npm run db:migrate`
`npm run db:seed`
`npm run build`
`node -r dotenv/config build/index.js`
change code.mjs to change the default username (which is **atomtables** with password **password**)

## Shared email
Configure `EMAIL_IMAP_HOST`, `EMAIL_IMAP_PORT`, `EMAIL_IMAP_SECURE`, `EMAIL_SMTP_HOST`, `EMAIL_SMTP_PORT`, `EMAIL_SMTP_SECURE`, `EMAIL_USER`, and `EMAIL_PASSWORD` in the local `.env` file. `EMAIL_IMAP_SENT_MAILBOX` can override automatic Sent-folder detection. For Gmail, use a dedicated account with IMAP enabled and an app password; Gmail does not allow ordinary account passwords for IMAP/SMTP. Never commit `.env` or real mailbox credentials.

The email page is permission-gated: `email` grants mailbox access, `email_send` grants final sending and review-queue access, `email_request` grants draft/request access, and `email_delete` grants mailbox deletion. Administrators can assign these permissions from the email page.
## note:
- generate and migrate database after finishing the TODO
- rn the TODO is to create permissions that allow the user to access whatever they should be
- i created roles so in the code we'll make it so roles implicitly grant certain permissions
- probably also make it so you can explicitly revoke permissions from a lead (who might have TODO creation perms)
- implicit's all there so the permissions property in schema.ts (database schema) only tells what permissions are explicitly granted
- for now let's finish up the structure of the user
- take a look at auth.js cuz i took all the demo stuff and dumped it in there, basically we have to write actions with those functions as the body
- dont worry about all that for now tho because thats all frontend stuff
- you work on the backend ill work on the frontend and when we commit hopefully we dont have merge conflicts
- pray that the git doesnt get reset 😭🙏

## if youre here for flavortown:
this is the portion of the repo i worked on, so its only the messaging features that ive worked on for the most part.
the messaging is supposed to centralise the sources where people have to communicate. it can also mean that team members without advanced smartphone features or limited data can get other forms of text like sms or email to receive and respond to messages. 

demo video
https://github.com/user-attachments/assets/942d3f93-deb0-42dc-afa9-d89df8842288

