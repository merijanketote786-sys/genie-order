/** HB POS super admin WhatsApp number for customer help and plan questions. */
export const SUPPORT_WHATSAPP = "+923034323640";

/** Ready-made first messages for the support chat (the customer can edit before sending). */
export const SUPPORT_TEXT = {
  help: "Hello HB POS Support, I need help with HB POS.",
  plans: "Hello HB POS, I would like to know about the subscription plans.",
  plan: (name: string) => `Hello HB POS, I am interested in the ${name} plan. Please share the details.`,
};
