const { Schema, model } = require('mongoose');
module.exports = model('Announcement', new Schema({
  title: { type: String, required: true, maxlength: 80 },
  text: { type: String, required: true, maxlength: 300 },
  active: { type: Boolean, default: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true }));
