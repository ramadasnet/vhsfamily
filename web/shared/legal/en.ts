import type {LegalDocuments} from "."

export default {
    terms: {
        intro: "These Terms govern your use of VHS Family, a private library for storing, organizing, watching and sharing family videos, including our website and apps. The service is operated by the Brazilian company identified below.",
        sections: [
            {
                title: "Accounts and family access",
                paragraphs: [
                    "By creating an account or using VHS Family, you agree to these Terms. You must have legal capacity to accept them; otherwise a parent or legal guardian must act on your behalf. Protect your sign-in account and invitation links, and tell us if you suspect unauthorized access.",
                    "The family owner manages invitations and subscriptions. Invited members can access the shared library and may be able to download videos. Invite only people you trust. Removing access does not recall copies already downloaded."
                ]
            },
            {
                title: "Your videos and acceptable use",
                paragraphs: [
                    "You keep your rights to the content you upload. You allow us and the providers we use to store, process and display it as needed to provide the features you use and share it with your family. This permission does not allow us to use your videos for advertising.",
                    "Upload or import only content you have the rights and permissions to share, including when it depicts other people or children. Do not upload unlawful content, violate copyright or privacy, share access without permission, or interfere with the service or another family's library."
                ]
            },
            {
                title: "AI-generated covers",
                paragraphs: [
                    "We use OpenRouter and the model providers it routes to for album covers. A cover may be generated automatically after a web upload or import if the plan has an included creation available; that automatic action does not spend paid credits. Generated covers may be inaccurate. Review them before using or sharing them."
                ]
            },
            {
                // Draft: needs a lawyer's check before cloud highlights are switched on.
                feature: "highlights",
                title: "Highlights films made in the cloud",
                paragraphs: [
                    "When you ask for a highlights film, programs on our servers choose moments from the album and edit them into a film. The choice is automatic and may leave out moments that matter to you. If you allow AI to help, the words it writes may be inaccurate. Watch the film before you share it.",
                    "The number of films and changes is limited, as shown on the album page, and we may refuse new films when the service has reached its limits. A film you don't save to the album is deleted on the date shown with it.",
                    "Only ask for a film of footage you are allowed to use, including footage of children and other people. If you upload music, you confirm that you have the rights needed to use it in your film and to share that film. The rights to your music and films stay with you or with whoever holds them."
                ]
            },
            {
                title: "Plans and payment",
                paragraphs: [
                    "The Free and Premium plans have different limits. Premium is a recurring subscription that renews unless cancelled. The hosted Creem checkout shows the current price, billing interval and applicable taxes before payment. Storage above the included allowance and extra AI creations may incur charges; AI credits can also be purchased separately where available.",
                    "Creem processes payments and provides the hosted billing portal. The family owner can use the portal to manage or cancel a subscription. Cancelling stops future renewals; check the portal for when the change takes effect. Any checkout terms apply alongside these Terms, without limiting rights you have by law."
                ]
            },
            {
                title: "Withdrawal and refunds",
                paragraphs: [
                    "If Brazil's Consumer Defense Code applies, you generally have seven days to withdraw from an online purchase, counted as provided by Article 49. To request withdrawal or a refund, contact us using the details above or use Creem's payment support. This does not limit your other statutory remedies."
                ]
            },
            {
                title: "Availability and ending your use",
                paragraphs: [
                    "Features depend on your device and on services we use. Maintenance, outages or provider changes may interrupt service. Keep your own copies of important videos. If your plan changes, the limits of your new plan apply.",
                    "You may stop using VHS Family and request account closure at any time. Cancelling a paid subscription and requesting account closure are separate steps. We may restrict access if required by law or to address serious misuse or security risks. Your mandatory consumer rights remain unchanged."
                ]
            },
            {
                title: "Applicable law and disputes",
                paragraphs: [
                    "Brazilian law governs these Terms. Disputes may be brought before the competent courts in Brazil without restricting your right to bring a claim in the courts of your domicile or any other forum available under mandatory consumer law."
                ]
            }
        ]
    },
    privacy: {
        intro: "This policy explains how VHS Family handles personal data when you use our website and apps. The Brazilian company identified below is the controller for the service under Brazil's General Data Protection Law (LGPD, Law No. 13,709/2018).",
        sections: [
            {
                title: "What we collect",
                paragraphs: [
                    "Accounts and families: your name, email address, profile picture and account identifier as supplied by your sign-in provider, language preference, family membership and role, and invitation details such as an invitee's email if provided.",
                    "Your library: uploaded or imported videos, thumbnails, album and video titles and descriptions, technical details such as size and duration, upload source, watching progress and content you create with the service.",
                    "Billing and support: plan and billing status, Creem customer and subscription IDs, billable usage and messages you send to support. Creem collects payment details at checkout; VHS Family does not receive your full card number. We also process session information needed to keep you signed in and operate the service."
                ]
            },
            {
                title: "How and why we use data",
                paragraphs: [
                    "We use data to provide your account, store and stream videos, enable family sharing and imports, generate covers, administer billing and answer support requests. Where applicable, we rely on performance of a contract or steps you request before entering one.",
                    "Where permitted, we use data for legitimate interests such as protecting the service and preventing fraud or misuse, taking your rights into account. We also process data to meet legal obligations, such as tax and accounting requirements, or to exercise or defend legal claims. Where we rely on consent, you may withdraw it at any time."
                ]
            },
            {
                title: "Who receives data",
                paragraphs: [
                    "Your family members can access the shared library. Cloudflare provides hosting and database services (Workers and D1) and stores videos, thumbnails and covers in R2. When you email an invitation, Cloudflare also delivers it: the invited person receives your name, your family's name and the invitation link. Google, Apple or Microsoft provides sign-in when you choose that provider.",
                    "Google Photos is a separate connection. If you authorize it, we use Google Photos Picker access to retrieve the items you select and copy imported videos into your family library. Revoking that permission in your Google account stops future access; it does not delete copies already imported.",
                    "When city lookup is enabled, we send rounded GPS coordinates or the city search you enter to LocationIQ or Geoapify to look up city-level locations. These requests do not include your photos or videos.",
                    "When you open Creem checkout, we send your account email or existing Creem customer ID and internal account and family identifiers. Creem processes payments, manages the billing portal and handles payment information under its own privacy policy. If you use the support chat on Help, RAGPulse receives the messages you submit."
                ]
            },
            {
                title: "AI and your media",
                paragraphs: [
                    "To generate an album cover, we send a prompt derived from album and video titles, descriptions and dates, and may send selected video thumbnails as reference images, to OpenRouter and the model it routes to. The cover request does not send the complete video. Cover generation may run automatically after a web upload or import when the plan has an included creation available. Avoid including information in your library that you are not allowed to share for this processing."
                ]
            },
            {
                // Draft: needs a lawyer's check before cloud highlights are switched on.
                feature: "highlights",
                title: "Highlights films made in the cloud",
                paragraphs: [
                    "Highlights films are optional and based on your consent. We ask for it on the album page before your first film, and again when the text or what AI is used for changes. You can withdraw it there at any time under “Privacy choices”. That stops films that are being made; finished films stay until you delete them or they expire.",
                    "To make a film, programs on servers hosted by Cloudflare go through the pictures and sound of the album you chose. They measure sharpness, light, movement and loudness, whether someone is speaking, and where in a picture faces are. They do not identify or compare people, and they do not transcribe speech.",
                    "Only if you also allow AI, small still pictures from the album are sent to an AI model that runs at Cloudflare. When it writes titles or captions, it also receives the album's name, the recording dates and the names of cities. It receives no sound and no complete videos. The consent screen lists what AI is used for. Cloudflare states that it does not use this content to train AI models.",
                    "The pictures, sound and stills may show children. Ask for a film, and allow AI, only when you have the necessary authority and permissions for the children and other people in the album.",
                    "The measurements, including where faces are, are kept with each photo or video until it is deleted. Temporary files are removed when a film is finished or stopped. Only the person who asked for a film can see it until they save it to the album, where it becomes a video of the family library. A film that isn't saved is deleted on the date shown with it. We keep a record of your consent until you withdraw it or delete your account, and records of the films made and their cost for up to about four months, to apply the limits.",
                    "Music you upload can only be seen and used by you. We keep it until you delete it, leave the family or delete your account; films already made keep their sound. When a film is ready, we may email the person who asked for it, delivered by Cloudflare. The email names the album."
                ]
            },
            {
                title: "Cookies and stored preferences",
                paragraphs: [
                    "We use cookies to keep you signed in, support the sign-in flow and remember your language. Your browser can also save player preferences on your device. The embedded support chat may use its own storage."
                ]
            },
            {
                title: "Children's data",
                paragraphs: [
                    "Family videos may depict children. Only upload or share them when you have the necessary authority and permissions. Where we process personal data about children or adolescents, we consider their best interests and follow the LGPD, including obtaining specific, prominent parental or guardian consent where required. A parent or guardian may contact us to exercise applicable rights."
                ]
            },
            {
                title: "Retention and international transfers",
                paragraphs: [
                    "We keep personal data as needed to provide the service, manage the shared library and meet legal or contractual obligations. You can remove videos you are allowed to manage and ask us to close your account or delete personal data. Some records may need to be retained for legal, billing, security or dispute purposes. We cannot erase copies already downloaded by family members.",
                    "Some providers may process or store data outside Brazil. Where the LGPD applies to an international transfer, it must use an applicable legal transfer mechanism, such as contractual safeguards recognized by the Brazilian National Data Protection Authority (ANPD)."
                ]
            },
            {
                title: "Your LGPD rights",
                paragraphs: [
                    "You may ask us to confirm processing, give you access, correct data, anonymize, block or delete unnecessary or unlawfully processed data, provide portability where applicable, and tell you who receives your data. You may ask about the consequences of refusing consent, withdraw consent, request deletion of data processed on that basis subject to legal exceptions, object to unlawful processing, and request review of solely automated decisions affecting your interests where applicable.",
                    "Use the contact details above to exercise your rights. We may verify your identity before responding. You can also lodge a complaint with Brazil's National Data Protection Authority (ANPD)."
                ]
            }
        ]
    }
} satisfies LegalDocuments
