const { Schema, model } = require('mongoose');
const message = new Schema({
  from: { type: String, enum: ['user', 'admin'], required: true },
  text: { type: String, required: true, maxlength: 2000 },
  at: { type: Date, default: Date.now }
}, { _id: false });
module.exports = model('SupportTicket', new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['support', 'premium'], default: 'support' },
  subject: { type: String, maxlength: 120, default: 'Soporte' },
  status: { type: String, enum: ['open', 'answered', 'closed'], default: 'open' },
  priority: { type: String, enum: ['normal', 'urgent'], default: 'normal' },
  messages: { type: [message], default: [] },
  readByUser: { type: Boolean, default: true },
  readByAdmin: { type: Boolean, default: false }
}, { timestamps: true }));
