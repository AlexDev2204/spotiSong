const { Schema, model } = require('mongoose');
module.exports = model('ErrorLog', new Schema({
  source: { type: String, enum: ['server', 'client'], default: 'server' },
  message: { type: String, maxlength: 500 },
  stack: { type: String, maxlength: 4000 },
  path: { type: String, maxlength: 300 },
  user: { type: Schema.Types.ObjectId, ref: 'User' },
  resolved: { type: Boolean, default: false }
}, { timestamps: true }));
