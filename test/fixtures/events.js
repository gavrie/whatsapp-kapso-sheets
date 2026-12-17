// Made-up events shaped like Kapso's webhook docs. Numbers and names are fake.
const conversation = {
  id: "conv-0001",
  phone_number: "+972501234567",
  contact_name: "Test Customer",
  phone_number_id: "123456789012345",
};

function received(message) {
  return {
    message: {
      from: "972501234567",
      timestamp: "1797519908",
      ...message,
      kapso: { direction: "inbound", status: "received", origin: "cloud_api", has_media: false, ...message.kapso },
    },
    conversation,
    is_new_conversation: false,
    phone_number_id: "123456789012345",
  };
}

export const textReceived = received({
  id: "wamid.TEXT1",
  type: "text",
  text: { body: "world" },
  kapso: { content: "world" },
});

export const textSent = {
  message: {
    id: "wamid.SENT1",
    timestamp: "1797519960",
    type: "text",
    to: "972507654321",
    text: { body: "hello back" },
    kapso: { direction: "outbound", status: "sent", origin: "business_app", has_media: false, content: "hello back" },
  },
  conversation: { ...conversation, phone_number: "+972507654321", contact_name: "Other Friend", id: "conv-0002" },
  phone_number_id: "123456789012345",
};

export const audioReceived = received({
  id: "wamid.AUDIO1",
  type: "audio",
  audio: { id: "media_id_456" },
  kapso: {
    has_media: true,
    content: "[Audio attached] (voice.ogg) URL: https://api.kapso.ai/media/x\nTranscript: Hello, I need help",
    transcript: { text: "Hello, I need help", language: "eng", confidence: 0.99 },
    media_url: "https://api.kapso.ai/media/x",
  },
});

export const imageReceived = received({
  id: "wamid.IMG1",
  type: "image",
  image: { caption: "Photo description", id: "media_id_123" },
  kapso: {
    has_media: true,
    content: "Photo description Image attached (photo.jpg) URL: https://api.kapso.ai/media/y",
    media_url: "https://api.kapso.ai/media/y",
  },
});

export const locationReceived = received({
  id: "wamid.LOC1",
  type: "location",
  location: { latitude: 32.08, longitude: 34.78, name: "Test Beach", address: "1 Example St, Tel Aviv" },
  kapso: { content: "" },
});

export const replyReceived = received({
  id: "wamid.REPLY1",
  type: "text",
  context: { id: "wamid.TEXT0", from: "972509999999" },
  text: { body: "yes please" },
  kapso: { content: "yes please" },
});

export const formulaReceived = received({
  id: "wamid.FORMULA1",
  type: "text",
  text: { body: "=1+1" },
  kapso: { content: "=1+1" },
});

// Sender hidden behind a username: no phone fields anywhere.
export const usernameOnlyReceived = {
  message: {
    id: "wamid.USER1",
    timestamp: "1797519908",
    type: "text",
    from_user_id: "US.13491208655302741918",
    username: "@testusername",
    text: { body: "hi" },
    kapso: { direction: "inbound", status: "received", origin: "cloud_api", content: "hi" },
  },
  conversation: { id: "conv-0003" },
  phone_number_id: "123456789012345",
};
