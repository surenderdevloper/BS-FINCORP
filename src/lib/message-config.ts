import { dbConnect } from "@/lib/db";
import { getAppConfig } from "@/models/AppConfig";
import { getCompanySetting } from "@/models/CompanySetting";
import { SMS_BRANDING, buildSmsMessage } from "@/lib/sms";
import {
  WHATSAPP_BRANDING,
  buildCollectionFollowUpMessage,
  buildCustomChatMessage,
  buildEmiReminderMessage,
  buildPaymentConfirmationMessage,
  buildStatementMessage,
} from "@/lib/whatsapp";

/**
 * Server-side message configuration for the WhatsApp/SMS composers. Resolves
 * the company branding plus any developer-defined templates. Every template is
 * an empty string by default, which makes the composers fall back to their
 * built-in messages (identical to the original behaviour). Never throws.
 */
export interface MessageSettings {
  brand: string;
  officePhone: string;
  wa: {
    upcoming: string;
    duetoday: string;
    overdue: string;
    payment: string;
    followupFriendly: string;
    followupStatus: string;
    followupContact: string;
    statement: string;
    chat: string;
  };
  sms: { upcoming: string; overdue: string };
}

export { WA_TEMPLATES_META, SMS_TEMPLATES_META } from "@/lib/message-templates";

export function getDefaultMessageTemplates(brand: string, officePhone: string = "") {
  const contact = officePhone ? `\nContact: ${officePhone}` : "";
  return {
    waTemplates: {
      upcoming: [
        "नमस्ते {name} जी,",
        "आपके लोन {loan} की EMI {amount} दिनांक {date} को देय है।",
        "कृपया समय पर भुगतान करें।",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
      duetoday: [
        "नमस्ते {name} जी,",
        "आपके लोन {loan} की EMI {amount} आज दिनांक {date} को देय है।",
        "कृपया आज ही भुगतान करें।",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
      overdue: [
        "नमस्ते {name} जी,",
        "आपके लोन {loan} की EMI {amount} दिनांक {date} को देय थी, जो अब बकाया है।",
        "कृपया शीघ्र भुगतान करें।",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
      payment: [
        "नमस्ते {name} जी,",
        "आपके लोन {loan} की EMI राशि {amount} सफलतापूर्वक प्राप्त हो गई है।",
        "रसीद संख्या: {receipt}",
        "दिनांक: {date}",
        "धन्यवाद!",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
      followupFriendly: [
        "नमस्ते {name} जी,",
        "यह आपके लोन {loan} की बकाया EMI {amount} के संबंध में एक विनम्र स्मरण पत्र है।",
        "कृपया जल्द से जल्द भुगतान करने की कृपा करें।",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
      followupStatus: [
        "नमस्ते {name} जी,",
        "आपके लोन {loan} की EMI {amount} बकाया चल रही है।",
        "कृपया बताएं कि आप इसका भुगतान किस तारीख तक करेंगे?",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
      followupContact: [
        "नमस्ते {name} जी,",
        "आपके लोन {loan} की EMI {amount} बकाया है।",
        "कृपया तुरंत हमारे कार्यालय से संपर्क करें।",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
      statement: [
        "नमस्ते {name} जी,",
        "आपके खाते का विवरण:",
        "कुल सक्रिय ऋण: {total_loan}",
        "कुल जमा राशि: {total_paid}",
        "कुल बकाया राशि: {outstanding}",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
      chat: `नमस्ते {name} जी,\n${brand} में आपका स्वागत है। हम आपकी क्या सहायता कर सकते हैं?`,
    },
    smsTemplates: {
      upcoming: [
        "नमस्ते {name} जी,",
        "आपके लोन {loan} की EMI {amount} दिनांक {date} को देय है।",
        "कृपया समय पर भुगतान करें।",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
      overdue: [
        "नमस्ते {name} जी,",
        "आपके लोन {loan} की EMI {amount} दिनांक {date} को देय थी, जो अब बकाया है।",
        "कृपया शीघ्र भुगतान करें।",
        "",
        `- ${brand}${contact}`,
      ].join("\n"),
    },
  };
}

const EMPTY: MessageSettings = {
  brand: WHATSAPP_BRANDING || SMS_BRANDING,
  officePhone: "",
  wa: {
    upcoming: "",
    duetoday: "",
    overdue: "",
    payment: "",
    followupFriendly: "",
    followupStatus: "",
    followupContact: "",
    statement: "",
    chat: "",
  },
  sms: { upcoming: "", overdue: "" },
};

export async function getMessageSettings(): Promise<MessageSettings> {
  try {
    await dbConnect();
    const [config, company] = await Promise.all([getAppConfig(), getCompanySetting()]);
    return {
      brand: company.companyName?.trim() || WHATSAPP_BRANDING || SMS_BRANDING,
      officePhone: company.phone?.trim() || "",
      wa: {
        upcoming: config.waTemplates?.upcoming ?? "",
        duetoday: config.waTemplates?.duetoday ?? "",
        overdue: config.waTemplates?.overdue ?? "",
        payment: config.waTemplates?.payment ?? "",
        followupFriendly: config.waTemplates?.followupFriendly ?? "",
        followupStatus: config.waTemplates?.followupStatus ?? "",
        followupContact: config.waTemplates?.followupContact ?? "",
        statement: config.waTemplates?.statement ?? "",
        chat: config.waTemplates?.chat ?? "",
      },
      sms: {
        upcoming: config.smsTemplates?.upcoming ?? "",
        overdue: config.smsTemplates?.overdue ?? "",
      },
    };
  } catch {
    return EMPTY;
  }
}
